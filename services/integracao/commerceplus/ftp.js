const net = require('net');
const tls = require('tls');

/*
 * Commerceplus — cliente FTP mínimo para as fotos dos produtos (fotos.js). Só o que a integração usa: entrar, listar os
 * nomes, enviar e apagar um arquivo na pasta do login (como o desktop), em modo passivo, com ou sem TLS explícito.
 *
 * Conexão de dados: EPSV e, se o servidor não aceitar, PASV. No PASV vale sempre o endereço da conexão de controle (nunca
 * o que o servidor devolve): servidores atrás de NAT devolvem o endereço interno.
 * TLS: o certificado precisa ser válido; o nome dele pode ser outro (hospedagem compartilhada usa o nome do servidor).
 * A senha nunca entra em mensagem de erro.
 */

class ErroFtp extends Error {
    constructor(mensagem, codigo = 0) { super(mensagem); this.codigo = codigo; }
}

const TEMPO_MS = 30000;

/** "servidor", "ftp.servidor" ou "servidor:porta" → { host, port }. Sem www./ftp. leva o ftp. na frente, como o desktop. */
function endereco(servidor) {
    const limpo = String(servidor || '').trim().replace(/^ftps?:\/\//i, '').replace(/\/.*$/, '');
    const m = limpo.match(/^(.*?)(?::(\d{1,5}))?$/);
    let host = m[1];
    const local = host === 'localhost' || net.isIP(host) > 0;
    if (host && !local && !/(^|\.)(www|ftp)\./i.test(host)) host = `ftp.${host}`;
    return { host, port: Number(m[2]) || 21, local: host === 'localhost' || host === '127.0.0.1' };
}

/** Abre a conexão e entra. Devolve { listar, enviar, apagar, sair }. opcoes: { usuario, senha, seguro, tempoMs, tls }. */
async function conectar(servidor, { usuario, senha, seguro = false, tempoMs = TEMPO_MS, tls: opcoesTls = {} } = {}) {
    const { host, port } = endereco(servidor);
    if (!host) throw new ErroFtp('servidor de FTP não informado');
    const seguranca = { servername: net.isIP(host) ? undefined : host, checkServerIdentity: () => undefined, ...opcoesTls };
    let controle = null;
    let buffer = '';
    let linhas = [];
    let espera = null;
    let falha = null;

    const encerrar = (erro) => {
        falha = falha || erro;
        if (espera) { const e = espera; espera = null; e.reject(falha); }
    };
    const motivo = (e) => new ErroFtp(e && e.code ? `sem conexão com o FTP (${e.code})` : 'sem conexão com o FTP');
    const respostas = [];
    const receber = (dados) => {
        buffer += dados.toString('latin1');
        let i = buffer.indexOf('\n');
        for (; i >= 0; i = buffer.indexOf('\n')) {
            const linha = buffer.slice(0, i).replace(/\r$/, '');
            buffer = buffer.slice(i + 1);
            linhas.push(linha);
            const fim = linha.match(/^(\d{3}) /);
            const inicio = linhas[0].match(/^(\d{3})/);
            if (fim && inicio && fim[1] === inicio[1]) {
                respostas.push({ codigo: Number(fim[1]), texto: linhas.join(' ').slice(0, 300) });
                linhas = [];
            }
        }
        if (espera && respostas.length) { const e = espera; espera = null; e.resolve(respostas.shift()); }
    };
    const ligar = (s) => {
        s.on('data', receber);
        s.on('error', (e) => encerrar(motivo(e)));
        s.on('close', () => encerrar(new ErroFtp('o servidor de FTP encerrou a conexão')));
        s.setTimeout(tempoMs, () => { encerrar(new ErroFtp('o servidor de FTP não respondeu a tempo')); s.destroy(); });
    };
    const resposta = () => {
        if (respostas.length) return Promise.resolve(respostas.shift());
        if (falha) return Promise.reject(falha);
        return new Promise((resolve, reject) => { espera = { resolve, reject }; });
    };
    /** Envia um comando e espera a resposta com um dos códigos aceitos. */
    const comando = async (texto, aceitos, nome) => {
        if (/[\r\n]/.test(texto)) throw new ErroFtp('nome ou acesso do FTP com caractere inválido');
        if (falha) throw falha;
        controle.write(`${texto}\r\n`);
        const r = await resposta();
        if (!aceitos.some((a) => String(r.codigo).startsWith(String(a)))) throw new ErroFtp(`${nome} (${r.texto})`, r.codigo);
        return r;
    };

    controle = net.connect({ host, port });
    ligar(controle);
    try {
        const r = await resposta();
        if (r.codigo !== 220) throw new ErroFtp(`o FTP recusou a conexão (${r.texto})`, r.codigo);
        if (seguro) {
            await comando('AUTH TLS', [234], 'o FTP não aceita conexão segura (TLS)');
            const aberto = controle;
            aberto.removeAllListeners('data'); aberto.removeAllListeners('close'); aberto.removeAllListeners('timeout');
            controle = await new Promise((resolve, reject) => {
                const s = tls.connect({ socket: aberto, ...seguranca }, () => resolve(s));
                s.once('error', (e) => reject(new ErroFtp(`a conexão segura com o FTP falhou (${e.code || 'certificado'})`)));
            });
            ligar(controle);
        }
        const u = await comando(`USER ${usuario || ''}`, [230, 331], 'o FTP recusou o usuário');
        if (u.codigo === 331) {
            await comando(`PASS ${senha || ''}`, [230, 202], 'o FTP recusou o usuário ou a senha').catch((e) => {
                throw e.codigo ? new ErroFtp('o FTP recusou o usuário ou a senha', e.codigo) : e;
            });
        }
        if (seguro) { await comando('PBSZ 0', [2], 'o FTP recusou o PBSZ'); await comando('PROT P', [2], 'o FTP recusou os dados protegidos'); }
        await comando('TYPE I', [2], 'o FTP recusou o modo binário');
    } catch (erro) {
        controle.destroy();
        throw erro;
    }

    async function abrirDados() {
        let porta = 0;
        try {
            const r = await comando('EPSV', [229], 'EPSV');
            porta = Number((r.texto.match(/\(\|\|\|(\d+)\|\)/) || [])[1]) || 0;
        } catch (e) { if (!e.codigo) throw e; }
        if (!porta) {
            const r = await comando('PASV', [227], 'o FTP recusou o modo passivo');
            const m = r.texto.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/);
            porta = m ? Number(m[5]) * 256 + Number(m[6]) : 0;
        }
        if (!porta) throw new ErroFtp('o FTP não informou a porta dos dados');
        const s = net.connect({ host: controle.remoteAddress || host, port: porta });
        s.setTimeout(tempoMs, () => s.destroy(new ErroFtp('os dados do FTP não chegaram a tempo')));
        await new Promise((resolve, reject) => { s.once('connect', resolve); s.once('error', (e) => reject(e instanceof ErroFtp ? e : motivo(e))); });
        return s;
    }

    /** Transferência: comando na conexão de controle e conteúdo na de dados. Devolve o que o servidor mandou. */
    async function transferir(texto, nome, conteudo = null) {
        const bruto = await abrirDados();
        const partes = [];
        try {
            await comando(texto, [125, 150], nome);
            const dados = seguro ? tls.connect({ socket: bruto, ...seguranca, session: controle.getSession && controle.getSession() }) : bruto;
            const fim = new Promise((resolve, reject) => {
                dados.on('data', (d) => partes.push(d));
                dados.once('close', resolve);
                dados.once('error', (e) => reject(e instanceof ErroFtp ? e : motivo(e)));
            });
            if (conteudo) dados.end(conteudo); else dados.resume();
            await fim;
        } catch (erro) { bruto.destroy(); throw erro; }
        const r = await resposta();
        if (![226, 250].includes(r.codigo)) throw new ErroFtp(`${nome} (${r.texto})`, r.codigo);
        return Buffer.concat(partes);
    }

    return {
        /** Nomes dos arquivos da pasta (vazia: alguns servidores respondem 450/550). */
        async listar() {
            try {
                const r = await transferir('NLST', 'o FTP não listou os arquivos');
                return r.toString('latin1').split(/\r?\n/).map((l) => l.trim().replace(/^.*\//, '')).filter(Boolean);
            } catch (e) { if ([450, 550].includes(e.codigo)) return []; throw e; }
        },
        enviar: (nome, conteudo) => transferir(`STOR ${nome}`, `o FTP recusou o arquivo ${nome}`, conteudo),
        async apagar(nome) {
            try { await comando(`DELE ${nome}`, [250], `o FTP não apagou o arquivo ${nome}`); } catch (e) { if (e.codigo !== 550) throw e; }
        },
        async sair() {
            await comando('QUIT', [2], 'sair').catch(() => {});
            controle.destroy();
        },
    };
}

module.exports = { conectar, endereco, ErroFtp };
