const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const ftp = require('./ftp');
const anuncios = require('./anuncios');

/*
 * Tray — fotos dos produtos e das grades (decisão 15). A loja recebe os endereços e baixa as imagens:
 *   POST /products/:id/images e POST /variants/:id/images  { "Images": { "picture_source_1": "https://...", ... até 15 } }
 * O desktop usava o cadastro do produto (picture_source_1 a 6), endereço que a Tray descontinuou.
 *
 * Endereço das fotos: sem FTP, a rota pública da API GET /integracao/tray/foto/<p|g><código da foto>-<resumo>.jpg (TRAY_URL_FOTOS ou
 * API_URL_PUBLICA), que entrega a foto reduzida ao que a loja aceita (JPG, até 2000 px e 350 KB). Com FTP configurado, os
 * mesmos arquivos vão para a pasta do login e o endereço é o do site. O resumo do conteúdo no nome faz a foto trocada ter
 * endereço novo: a loja não busca de novo um nome que já recebeu.
 *
 * tray_foto guarda o que cada anúncio já recebeu: sem mudança nada é enviado, e as posições que sobraram vão com " ", que as
 * limpa na loja. Do FTP só saem os arquivos que a web pôs (o desktop apagava qualquer nome que contivesse o código).
 * Foto ilegível não trava: as demais vão e o problema fica no resultado.
 */

const MAX_FOTOS = 15;
const MAX_LADO = 2000;
const MAX_BYTES = 350 * 1024;
const texto = (v) => String(v ?? '').trim();
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const resumoDe = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);

class ErroFotos extends Error {
    constructor(mensagem, { definitivo = false } = {}) { super(mensagem); this.definitivo = definitivo; }
}

/** Foto no formato que a loja aceita: JPG até 2000 px e 350 KB (baixa a qualidade e, por fim, o tamanho). */
async function paraLoja(buffer) {
    const sharp = require('sharp');
    let saida = null;
    for (const [lado, qualidade] of [[MAX_LADO, 88], [MAX_LADO, 75], [1600, 75], [1200, 70], [1000, 60], [800, 50]]) {
        saida = await sharp(buffer).rotate().flatten({ background: '#ffffff' }).resize({ width: lado, height: lado, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: qualidade }).toBuffer();
        if (saida.length <= MAX_BYTES) return saida;
    }
    return saida;
}

const LETRA = { produto: 'p', grade: 'g' };
const nomeDa = (tipo, foto, buffer) => `${LETRA[tipo]}${foto.codigo}-${resumoDe(buffer)}.jpg`;

/** Fotos do cadastro: [{ codigo, seq, foto }]. */
async function doCadastro(tipo, codigo) {
    const [tabela, coluna] = tipo === 'grade' ? ['fotos_grade', 'GRADE'] : ['fotos_prod', 'PRODUTO'];
    const linhas = await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, FOTO AS foto FROM ${B('publico')}.${tabela} WHERE ${coluna} = :c ORDER BY SEQ, CODIGO LIMIT ${MAX_FOTOS + 1}`, { c: Number(codigo) });
    return linhas.map((l) => ({ codigo: Number(l.codigo), seq: Number(l.seq), foto: l.foto }));
}

/** Lê o conteúdo de cada foto: { lidas: [{ codigo, seq, nome, buffer }], avisos }. */
async function lerConteudos(tipo, fotos, opcoes = {}) {
    const { conteudo } = require('../magento2/fotos');
    const lidas = [];
    const avisos = [];
    for (const f of fotos) {
        try {
            const { buffer } = await conteudo(f, opcoes);
            lidas.push({ codigo: f.codigo, seq: f.seq, nome: nomeDa(tipo, f, buffer), buffer });
        } catch (e) { avisos.push(e.message); }
    }
    return { lidas, avisos };
}

/** Arquivo da rota pública: { buffer } ou null (nome inválido, foto excluída ou trocada). */
async function arquivo(nome) {
    const m = String(nome || '').match(/^([pg])(\d{1,10})-([0-9a-f]{16})\.jpg$/);
    if (!m) return null;
    const tabela = m[1] === 'g' ? 'fotos_grade' : 'fotos_prod';
    const [f] = await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, FOTO AS foto FROM ${B('publico')}.${tabela} WHERE CODIGO = :c`, { c: Number(m[2]) });
    if (!f) return null;
    const { buffer } = await require('../magento2/fotos').conteudo(f);
    return resumoDe(buffer) === m[3] ? { buffer: await paraLoja(buffer) } : null;
}

// ------------------------------------------------------------------------------------------------- FTP

function acessoFtp(conf, env = process.env) {
    if (!ftp.endereco(conf.ftpServidor).local && env.TRAY_LIBERADO !== 'S') {
        throw new ftp.ErroFtp('o envio ao FTP está desligado neste servidor da API (liberação feita pelo suporte da MaestriaTech)');
    }
    return { usuario: conf.ftpUsuario, senha: conf.ftpSenha, seguro: conf.ftpSeguro };
}

/** Entra, lista e sai (Testar conexão). Não envia nem apaga nada. */
async function testarFtp(conf, env = process.env) {
    const c = await ftp.conectar(conf.ftpServidor, acessoFtp(conf, env));
    try { await c.listar(); } finally { await c.sair(); }
}

/** Endereço das imagens do FTP, como o desktop, com o http:// que o envio novo da loja pede. */
function enderecoImagens(conf) {
    const pasta = texto(conf.ftpUrlImagens).replace(/\/+$/, '');
    if (/^https?:\/\//i.test(pasta)) return pasta;
    if (/www\./i.test(pasta)) return `http://${pasta}`;
    const servidor = texto(conf.ftpServidor).replace(/^ftps?:\/\//i, '').replace(/[:/].*$/, '').replace(/^(www|ftp)\./i, '');
    return `http://www.${servidor}${pasta ? `/${pasta.replace(/^\/+/, '')}` : ''}`;
}

/** Arquivos que a web pôs para estas fotos e que mudaram (puro). */
function antigos(existentes, novos) {
    const prefixos = new Set(novos.map((n) => n.split('-')[0]));
    return existentes.filter((n) => /^[pg]\d{1,10}-[0-9a-f]{16}\.jpg$/.test(n) && prefixos.has(n.split('-')[0]) && !novos.includes(n));
}

async function subirPeloFtp(conf, lidas, opcoes) {
    const c = await (opcoes.conectar || ftp.conectar)(conf.ftpServidor, acessoFtp(conf, opcoes.env));
    try {
        const existentes = await c.listar();
        for (const f of lidas) if (!existentes.includes(f.nome)) await c.enviar(f.nome, await paraLoja(f.buffer));
        for (const nome of antigos(existentes, lidas.map((f) => f.nome))) await c.apagar(nome);
    } finally { await c.sair(); }
}

/** Endereço público da API para as fotos, com o /cnpj/<cnpj> das instalações com várias empresas. '' sem ele. */
function basePublica() {
    const bancoEmpresa = require('../../../utils/banco_empresa');
    let url = '';
    try { url = bancoEmpresa.config('TRAY_URL_FOTOS') || bancoEmpresa.config('API_URL_PUBLICA') || ''; } catch (e) { url = process.env.TRAY_URL_FOTOS || process.env.API_URL_PUBLICA || ''; }
    url = texto(url).replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return '';
    let cnpj = '';
    try { cnpj = texto(bancoEmpresa.atual().cnpj).replace(/[^0-9A-Za-z]/g, ''); } catch (e) { cnpj = ''; }
    return `${url}${cnpj ? `/cnpj/${cnpj}` : ''}/integracao/tray/foto`;
}

// ------------------------------------------------------------------------------------------------- envio

/** Corpo do envio (puro): as posições que sobraram do último envio vão com " ". */
function corpo(urls, antes = 0) {
    const imagens = {};
    urls.slice(0, MAX_FOTOS).forEach((u, k) => { imagens[`picture_source_${k + 1}`] = u; });
    for (let k = urls.length; k < Math.min(antes, MAX_FOTOS); k += 1) imagens[`picture_source_${k + 1}`] = ' ';
    return { Images: imagens };
}

/** FOTO_PRODUTO e FOTO_GRADE. opcoes (testes): { ligados, fotos, lerArquivo, conectar, env, base }. */
async function enviar(conf, http, tipo, codigo, opcoes = {}) {
    const a = (opcoes.ligados || await anuncios.ler(conf.empresaId, tipo, [codigo])).get(Number(codigo));
    if (!a || !a.integrar) return { ok: true, nada: true, mensagem: `${tipo} desmarcado para a Tray nesta empresa: nada a enviar` };
    if (!a.alvos.length) return { ok: true, nada: true, mensagem: `${tipo} ainda sem código na loja: as fotos vão com o cadastro` };
    const fotos = opcoes.fotos || await doCadastro(tipo, codigo);
    const { lidas, avisos } = await lerConteudos(tipo, fotos.slice(0, MAX_FOTOS), opcoes);
    if (fotos.length > MAX_FOTOS) avisos.push(`a loja aceita até ${MAX_FOTOS} fotos: as demais não foram`);
    // Nenhuma foto legível não limpa as que estão na loja
    if (fotos.length && !lidas.length) return { ok: false, definitivo: true, mensagem: `Fotos não enviadas: ${avisos.join('; ')}` };
    const assinatura = crypto.createHash('sha256').update(lidas.map((f) => f.nome).join('|')).digest('hex');
    const enviados = [];
    const falhas = [];
    let iguais = 0;
    let base = null;
    for (const alvo of a.alvos) {
        const chave = { e: conf.empresaId, tipo: alvo.variacao ? 'VARIACAO' : 'PRODUTO', id: Number(alvo.id) };
        const [antes] = await consultar(`SELECT ASSINATURA AS assinatura, QUANTIDADE AS quantidade FROM ${B('principal')}.tray_foto WHERE EMPRESA_ID = :e AND TIPO = :tipo AND TRAY_ID = :id`, chave);
        const quantas = Number(antes && antes.quantidade) || 0;
        if ((antes && antes.assinatura === assinatura) || (!lidas.length && !quantas)) { iguais += 1; continue; }
        if (base === null) {
            if (conf.ftpServidor) {
                try { if (lidas.length) await subirPeloFtp(conf, lidas, opcoes); } catch (e) { return { ok: false, mensagem: `Fotos não enviadas: ${e.message}` }; }
                base = enderecoImagens(conf);
            } else base = opcoes.base !== undefined ? opcoes.base : basePublica();
            if (!base) throw new ErroFotos('sem FTP na integração e sem o endereço público da API no servidor (API_URL_PUBLICA): as fotos não foram enviadas', { definitivo: true });
        }
        try {
            const id = await anuncios.idNaLoja(http, alvo);
            await http.chamar('POST', `${alvo.variacao ? 'variants' : 'products'}/${encodeURIComponent(id)}/images`, { corpo: corpo(lidas.map((f) => `${base}/${f.nome}`), quantas) });
        } catch (erro) {
            if (erro.configuracao || erro.desligado || erro.rede || erro.status === 429) throw erro;
            falhas.push(`a loja recusou as fotos do código ${alvo.id}: ${erro.mensagemLoja || erro.message}`);
            continue;
        }
        await db().query(`INSERT INTO ${B('principal')}.tray_foto (EMPRESA_ID, TIPO, TRAY_ID, ASSINATURA, QUANTIDADE, DATA_ENVIO) VALUES (:e, :tipo, :id, :assinatura, :quantidade, NOW())
            ON DUPLICATE KEY UPDATE ASSINATURA = VALUES(ASSINATURA), QUANTIDADE = VALUES(QUANTIDADE), DATA_ENVIO = NOW()`, { replacements: { ...chave, assinatura, quantidade: lidas.length } });
        enviados.push(alvo.id);
    }
    const aviso = avisos.length ? `; ${[...new Set(avisos)].join('; ')}` : '';
    if (falhas.length) return { ok: false, mensagem: `Não enviado: ${falhas.join('; ')}${aviso}` };
    if (!enviados.length) return { ok: true, nada: !avisos.length, mensagem: `${iguais ? 'as fotos já estavam na loja' : 'sem fotos'}${aviso}` };
    return { ok: true, avisos, mensagem: `${lidas.length} foto(s) enviada(s) (código ${enviados.join(', ')} da loja)${aviso}` };
}

module.exports = { enviar, arquivo, paraLoja, corpo, antigos, enderecoImagens, basePublica, testarFtp, nomeDa, lerConteudos, MAX_FOTOS, MAX_BYTES, MAX_LADO, ErroFotos };
