const socket = io();

const videoPlayer = document.getElementById('video-player');
const idleContent = document.getElementById('idle-content');
const chamadaContent = document.getElementById('chamada-content');
const displayCaixa = document.getElementById('caixa-numero');
const audioDing = document.getElementById('audio-ding');
const overlay = document.getElementById('overlay-inicio');
const transicao = document.getElementById('transicao-mascote');
const imagemMascote = document.getElementById('imagem-mascote');

const config = Object.assign({
    esperaInicialMs: 5000,
    esperaAposChamadaMs: 5000,
    duracaoTransicaoMs: 3000,
    transicaoMascote: true
}, window.PAINEL_CONFIG || {});

let videoList = [];
let currentVideoIndex = 0;
let videosCarregados;

let iniciado = false;
let precisaAtivarVideo = false;
let estado = 'inicio';
let ciclo = 0;
let tentativaVideo = 0;
let ultimoTempoVideo = -1;

let idleTimer;
let transitionTimer;
let speechTimer;
let playbackTimer;
let retryTimer;

let bloqueioTela = null;
let audioChamadaEmAndamento = false;
let cancelarAudioChamada = () => {};

const videosComErro = new Set();

function tempo(valor, padrao) {
    return Number.isFinite(Number(valor)) && Number(valor) >= 0
        ? Number(valor)
        : padrao;
}

async function ativarAntiSono() {
    if (!iniciado || !('wakeLock' in navigator) || bloqueioTela) return;

    try {
        bloqueioTela = await navigator.wakeLock.request('screen');

        bloqueioTela.addEventListener('release', () => {
            bloqueioTela = null;
        });
    } catch (error) {
        // A ausência desse recurso não impede o funcionamento.
    }
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;

    ativarAntiSono();

    if (iniciado && estado === 'video' && videoPlayer.paused) {
        reproduzirVideo(ciclo);
    }
});

function registrarPainel() {
    socket.emit('registrar-painel', {
        iniciado,
        voz: Boolean(audioDing)
    });
}

socket.on('connect', registrarPainel);

async function carregarVideos() {
    let limite;

    const controle = typeof AbortController === 'function'
        ? new AbortController()
        : null;

    try {
        const files = await Promise.race([
            (async () => {
                const resposta = await fetch(
                    '/api/videos',
                    Object.assign(
                        { cache: 'no-store' },
                        controle ? { signal: controle.signal } : {}
                    )
                );

                if (!resposta.ok) {
                    throw new Error('Não foi possível listar os vídeos.');
                }

                return resposta.json();
            })(),

            new Promise((resolve, reject) => {
                limite = setTimeout(() => {
                    if (controle) controle.abort();

                    reject(new Error(
                        'Tempo de carregamento da lista de vídeos esgotado.'
                    ));
                }, 12000);
            })
        ]);

        const anterior = videoList[currentVideoIndex];

        videoList = Array.isArray(files)
            ? files.filter(file =>
                typeof file === 'string' &&
                /\.(mp4|webm|ogg)$/i.test(file)
            )
            : [];

        currentVideoIndex = Math.max(
            0,
            videoList.indexOf(anterior)
        );

        if (
            videoList.length &&
            estado !== 'video' &&
            estado !== 'transicao'
        ) {
            prepararVideoAtual();
        }
    } catch (error) {
        // Preserva uma lista já conhecida durante falhas da conexão.
        console.warn('Lista de vídeos indisponível:', error.message);
    } finally {
        clearTimeout(limite);
    }
}

function limparTemporizadores() {
    [
        idleTimer,
        transitionTimer,
        speechTimer,
        playbackTimer,
        retryTimer
    ].forEach(clearTimeout);

    cancelarAudioChamada();
    cancelarAudioChamada = () => {};
}

function ocultarTransicao() {
    transicao.classList.remove('ativa');
}

function ocultarInicio() {
    overlay.classList.add('encerrado');
    overlay.style.setProperty('display', 'none', 'important');
}

function pausarVideo() {
    tentativaVideo += 1;

    clearTimeout(playbackTimer);

    document.body.classList.remove('video-active');

    videoPlayer.pause();
    videoPlayer.style.display = 'none';

    ocultarTransicao();
}

function mostrarEspera() {
    estado = 'espera';

    pausarVideo();

    chamadaContent.style.display = 'none';
    idleContent.style.display = 'block';
}

function agendarRetorno(atraso) {
    clearTimeout(idleTimer);

    const cicloAgendado = ciclo;

    idleTimer = setTimeout(() => {
        if (!iniciado || cicloAgendado !== ciclo) return;

        if (estado === 'chamada' && audioChamadaEmAndamento) {
            agendarRetorno(500);
            return;
        }

        mostrarEspera();
        mostrarVideo(cicloAgendado);
    }, atraso);
}

function agendarNovaTentativaVideo() {
    clearTimeout(retryTimer);

    const cicloAgendado = ciclo;

    retryTimer = setTimeout(async () => {
        if (
            !iniciado ||
            cicloAgendado !== ciclo ||
            estado !== 'espera'
        ) {
            return;
        }

        videosCarregados = carregarVideos();
        await videosCarregados;

        if (cicloAgendado === ciclo && estado === 'espera') {
            mostrarVideo(cicloAgendado);
        }
    }, 10000);
}

function prepararVideoAtual() {
    if (!videoList.length) return;

    videoPlayer.src =
        '/videos/' + encodeURIComponent(videoList[currentVideoIndex]);

    videoPlayer.muted = true;
    videoPlayer.playsInline = true;
    videoPlayer.preload = 'auto';

    videoPlayer.load();
}

function iniciarSistema() {
    if (iniciado && !precisaAtivarVideo) return;

    ciclo += 1;

    const cicloInicio = ciclo;

    limparTemporizadores();

    iniciado = true;
    precisaAtivarVideo = false;

    ocultarInicio();
    ativarAntiSono();
    mostrarEspera();

    videoPlayer.muted = true;
    videoPlayer.playsInline = true;
    videoPlayer.setAttribute('muted', '');
    videoPlayer.setAttribute('playsinline', '');

    // Libera o áudio durante o clique na própria TV.
    if (audioDing) {
        audioDing.src = '/ding.mp3';
        audioDing.volume = 0;

        audioDing.play().then(() => {
            audioDing.volume = 1;

            if (cicloInicio === ciclo && estado !== 'chamada') {
                audioDing.pause();
                audioDing.currentTime = 0;
            }
        }).catch(() => {
            audioDing.volume = 1;
        });
    }

    // Prepara a reprodução no mesmo clique de início.
    if (videoPlayer.getAttribute('src')) {
        videoPlayer.play().then(() => {
            if (cicloInicio === ciclo && estado === 'espera') {
                videoPlayer.pause();
                videoPlayer.currentTime = 0;
            }
        }).catch(() => {});
    }

    if (!videosCarregados) {
        videosCarregados = carregarVideos();
    }

    registrarPainel();

    agendarRetorno(
        tempo(config.esperaInicialMs, 5000)
    );
}

async function mostrarVideo(cicloEsperado) {
    await videosCarregados;

    if (
        !iniciado ||
        cicloEsperado !== ciclo ||
        estado !== 'espera'
    ) {
        return;
    }

    if (!videoList.length) {
        agendarNovaTentativaVideo();
        return;
    }

    videosComErro.clear();

    const duracao = tempo(config.duracaoTransicaoMs, 3000);

    const usarTransicao =
        config.transicaoMascote &&
        duracao > 0 &&
        imagemMascote.complete &&
        imagemMascote.naturalWidth > 0;

    if (!usarTransicao) {
        estado = 'video';
        reproduzirVideo(cicloEsperado);
        return;
    }

    estado = 'transicao';

    transicao.style.setProperty('--duracao-voo', duracao + 'ms');

    ocultarTransicao();

    void transicao.offsetWidth;

    document.body.classList.add('video-active');
    videoPlayer.style.display = 'block';

    transicao.classList.add('ativa');

    // O início do vídeo não depende do evento da animação.
    transitionTimer = setTimeout(() => {
        if (
            cicloEsperado !== ciclo ||
            estado !== 'transicao'
        ) {
            return;
        }

        estado = 'video';

        ocultarTransicao();
        reproduzirVideo(cicloEsperado);
    }, duracao);
}

function vigiarVideo(cicloEsperado, tentativa) {
    clearTimeout(playbackTimer);

    playbackTimer = setTimeout(() => {
        tratarErroVideo(cicloEsperado, tentativa);
    }, 15000);
}

function solicitarAtivacaoVideo() {
    mostrarEspera();

    precisaAtivarVideo = true;

    overlay.classList.remove('encerrado');
    overlay.style.setProperty('display', 'flex', 'important');

    overlay.querySelector('p').textContent =
        'CLIQUE PARA ATIVAR OS VÍDEOS';
}

function reproduzirVideo(cicloEsperado) {
    if (
        cicloEsperado !== ciclo ||
        estado !== 'video' ||
        !videoList.length
    ) {
        return;
    }

    const tentativa = ++tentativaVideo;

    ultimoTempoVideo = -1;

    videoPlayer.muted = true;
    videoPlayer.playsInline = true;

    document.body.classList.add('video-active');
    videoPlayer.style.display = 'block';

    vigiarVideo(cicloEsperado, tentativa);

    videoPlayer.play().catch(error => {
        if (
            cicloEsperado !== ciclo ||
            tentativa !== tentativaVideo ||
            estado !== 'video'
        ) {
            return;
        }

        if (error.name === 'NotAllowedError') {
            solicitarAtivacaoVideo();
        } else if (error.name !== 'AbortError') {
            tratarErroVideo(cicloEsperado, tentativa);
        }
    });
}

function proximoVideo() {
    if (estado !== 'video' || !videoList.length) return;

    currentVideoIndex =
        (currentVideoIndex + 1) % videoList.length;

    prepararVideoAtual();
    reproduzirVideo(ciclo);
}

function tratarErroVideo(cicloEsperado, tentativa = tentativaVideo) {
    if (
        cicloEsperado !== ciclo ||
        tentativa !== tentativaVideo ||
        estado !== 'video'
    ) {
        return;
    }

    clearTimeout(playbackTimer);

    videosComErro.add(currentVideoIndex);

    if (videosComErro.size >= videoList.length) {
        mostrarEspera();
        agendarNovaTentativaVideo();
        return;
    }

    do {
        currentVideoIndex =
            (currentVideoIndex + 1) % videoList.length;
    } while (videosComErro.has(currentVideoIndex));

    prepararVideoAtual();
    reproduzirVideo(cicloEsperado);
}

videoPlayer.addEventListener('ended', proximoVideo);

videoPlayer.addEventListener('playing', () => {
    if (estado === 'video') {
        vigiarVideo(ciclo, tentativaVideo);
    }
});

videoPlayer.addEventListener('timeupdate', () => {
    if (
        estado !== 'video' ||
        videoPlayer.paused ||
        videoPlayer.ended
    ) {
        return;
    }

    if (
        Math.abs(videoPlayer.currentTime - ultimoTempoVideo) < 0.05
    ) {
        return;
    }

    ultimoTempoVideo = videoPlayer.currentTime;

    vigiarVideo(ciclo, tentativaVideo);
});

videoPlayer.addEventListener('error', () => {
    if (videoPlayer.error) {
        tratarErroVideo(ciclo);
    }
});

function tocarChamadaCaixa(caixa, cicloChamada) {
    if (!audioDing) {
        agendarRetorno(
            tempo(config.esperaAposChamadaMs, 5000)
        );
        return;
    }

    let falaIniciada = false;

    const atual = () =>
        iniciado &&
        estado === 'chamada' &&
        cicloChamada === ciclo;

    const limparDing = () => {
        clearTimeout(speechTimer);

        audioDing.removeEventListener('ended', tocarFala);
        audioDing.removeEventListener('error', tocarFala);
    };

    const encerrarFala = () => {
        if (!atual()) return;

        clearTimeout(speechTimer);

        audioChamadaEmAndamento = false;

        audioDing.removeEventListener('ended', encerrarFala);
        audioDing.removeEventListener('error', encerrarFala);

        agendarRetorno(
            tempo(config.esperaAposChamadaMs, 5000)
        );
    };

    const tocarFala = () => {
        if (falaIniciada || !atual()) return;

        falaIniciada = true;

        limparDing();

        audioDing.src =
            '/assets/audios/caixa_' + caixa + '_livre.mp3';

        audioDing.currentTime = 0;

        audioDing.addEventListener('ended', encerrarFala);
        audioDing.addEventListener('error', encerrarFala);

        speechTimer = setTimeout(() => {
            if (!atual()) return;

            audioDing.pause();
            encerrarFala();
        }, 15000);

        audioDing.play().catch(error => {
            if (atual() && error.name !== 'AbortError') {
                console.warn(
                    'Não foi possível reproduzir a chamada do caixa ' +
                    caixa + '.'
                );

                encerrarFala();
            }
        });
    };

    cancelarAudioChamada = () => {
        limparDing();

        audioDing.removeEventListener('ended', encerrarFala);
        audioDing.removeEventListener('error', encerrarFala);

        audioDing.pause();

        audioChamadaEmAndamento = false;
    };

    audioDing.pause();

    audioDing.src = '/ding.mp3';
    audioDing.currentTime = 0;
    audioDing.volume = 1;

    audioChamadaEmAndamento = true;

    audioDing.addEventListener('ended', tocarFala);
    audioDing.addEventListener('error', tocarFala);

    speechTimer = setTimeout(tocarFala, 6000);

    audioDing.play().catch(error => {
        if (error.name !== 'AbortError') {
            tocarFala();
        }
    });
}

// Mesmo evento utilizado pelos controles já instalados.
socket.on('nova-chamada', numero => {
    const caixa = Number(numero);

    if (
        !Number.isInteger(caixa) ||
        caixa < 1 ||
        caixa > 5
    ) {
        return;
    }

    ciclo += 1;

    const cicloChamada = ciclo;

    limparTemporizadores();
    pausarVideo();

    estado = 'chamada';

    idleContent.style.display = 'none';
    chamadaContent.style.display = 'block';

    displayCaixa.innerText = 'CAIXA ' + caixa;

    if (!iniciado) return;

    ocultarInicio();
    tocarChamadaCaixa(caixa, cicloChamada);
});

// Prepara o vídeo antes do clique de início.
videosCarregados = carregarVideos();

setInterval(() => {
    fetch('/').catch(() => {});
}, 600000);
