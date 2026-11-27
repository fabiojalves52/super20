const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
    maxHttpBufferSize: 16384
});

const paineis = new Map();

// A função de avisos de voz foi desativada.
app.get(['/avisos', '/avisos.html'], (req, res) => {
    res.redirect('/');
});

app.use(express.static(__dirname, {
    dotfiles: 'deny',
    index: false
}));

app.get('/api/videos', (req, res) => {
    res.set('Cache-Control', 'no-store');

    const pasta = path.join(__dirname, 'videos');

    try {
        const files = fs.existsSync(pasta)
            ? fs.readdirSync(pasta, { withFileTypes: true })
            : [];

        const videos = files
            .filter(file =>
                file.isFile() &&
                ['.mp4', '.webm', '.ogg'].includes(
                    path.extname(file.name).toLowerCase()
                )
            )
            .map(file => file.name);

        res.json(videos);
    } catch (error) {
        res.status(500).json([]);
    }
});

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/painel', (req, res) => {
    res.sendFile(path.join(__dirname, 'painel.html'));
});

function atualizarPaineis() {
    io.emit('paineis-status', {
        conectados: paineis.size,
        prontos: [...paineis.values()]
            .filter(painel => painel.pronto)
            .length
    });
}

io.on('connection', socket => {
    socket.on('registrar-painel', dados => {
        paineis.set(socket.id, {
            pronto: Boolean(dados && dados.iniciado)
        });

        atualizarPaineis();
    });

    socket.on('consultar-paineis', atualizarPaineis);

    // Mantém o comando usado pelos controles dos computadores.
    socket.on('chamar-caixa', numero => {
        const caixa = Number(numero);

        if (
            Number.isInteger(caixa) &&
            caixa >= 1 &&
            caixa <= 5
        ) {
            io.emit('nova-chamada', caixa);
        }
    });

    socket.on('enviar-aviso', (dados, confirmar) => {
        if (typeof confirmar === 'function') {
            confirmar({
                ok: false,
                erro: 'Os avisos de voz foram desativados. Use os botões dos caixas.'
            });
        }
    });

    socket.on('disconnect', () => {
        paineis.delete(socket.id);
        atualizarPaineis();
    });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
    console.log('Servidor Super 20 rodando na porta ' + PORT);
});
