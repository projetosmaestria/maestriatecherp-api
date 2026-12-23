const { QueryTypes } = require('sequelize');
const ftp = require('./ftp');

/*
 * Commerceplus — fotos do produto (decisão 12). A loja recebe os endereços das fotos no cadastro do produto e as baixa.
 *
 * Com o FTP configurado na integração, como o desktop: arquivo <sku>-<descrição ou sequência>.jpg na pasta do login
 * (espaço vira --) e endereço www.<servidor>/<endereço das imagens>/<arquivo>. As fotos antigas do SKU que não existem
 * mais no SAX são apagadas do FTP. Diferenças do desktop: só apaga arquivo cujo nome COMEÇA pelo SKU (ele procurava o SKU em
 * qualquer parte do nome e apagava as fotos de outros produtos), envia as novas antes de apagar as antigas, nome sem acento
 * e foto que não é JPG é convertida.
 *
 * Sem FTP: o endereço público da API (COMMERCEPLUS_URL_FOTOS ou API_URL_PUBLICA), na rota de leitura da foto que a API já
 * serve às telas — o mesmo caminho da AnyMarket (services/integracao/anymarket/fotos.js).
 *
 * Foto com problema NUNCA trava o produto: devolve { urls, avisos } e o cadastro segue com as que deram certo.
 */

const texto = (v) => String(v ?? '').trim();
const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });

function acessoFtp(conf, env = process.env) {
    if (!ftp.endereco(conf.ftpServidor).local && env.COMMERCEPLUS_LIBERADO !== 'S') {
        throw new ftp.ErroFtp('o envio ao FTP está desligado neste servidor da API (liberação feita pelo suporte da MaestriaTech)');
    }
    return { usuario: conf.ftpUsuario, senha: conf.ftpSenha, seguro: conf.ftpSeguro };
}

/** Entra, lista e sai (Testar conexão). Não envia nem apaga nada. */
async function testarFtp(conf, env = process.env) {
    const c = await ftp.conectar(conf.ftpServidor, acessoFtp(conf, env));
    try { await c.listar(); } finally { await c.sair(); }
}

/** Endereço base das imagens do FTP, como o desktop (sem http://). */
function enderecoImagens(conf) {
    const pasta = texto(conf.ftpUrlImagens).replace(/\/+$/, '');
    if (/^https?:\/\//i.test(pasta) || /www\./i.test(pasta)) return pasta;
    const servidor = texto(conf.ftpServidor).replace(/^ftps?:\/\//i, '').replace(/[:/].*$/, '').replace(/^(www|ftp)\./i, '');
    return `www.${servidor}${pasta ? `/${pasta.replace(/^\/+/, '')}` : ''}`;
}

/** Nome do arquivo de cada foto (puro), sem repetir. fotos: [{ seq, descricao }]. */
function nomesArquivos(sku, fotos) {
    const usados = new Set();
    const limpar = (v) => texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s/g, '--').replace(/[^A-Za-z0-9._-]/g, '');
    return fotos.map((f) => {
        const item = limpar(f.descricao).slice(0, 80) || String(f.seq);
        let nome = `${limpar(sku)}-${item}.jpg`;
        if (usados.has(nome.toLowerCase())) nome = `${limpar(sku)}-${item}-${f.seq}.jpg`;
        usados.add(nome.toLowerCase());
        return nome;
    });
}

/** Arquivos antigos do SKU que saem do FTP (puro). outros = SKUs da loja que começam por "<sku>-". */
function antigos(sku, existentes, novos, outros = []) {
    const manter = new Set(novos.map((n) => n.toLowerCase()));
    return existentes.filter((nome) => nome.startsWith(`${sku}-`) && /\.jpe?g$/i.test(nome) && !manter.has(nome.toLowerCase())
        && !outros.some((o) => nome.startsWith(`${o}-`)));
}

async function skusParecidos(empresa, sku) {
    const linhas = await consultar(`SELECT TRIM(COMMERCEPLUS_ID) AS sku FROM ${B('publico')}.produto_commerceplus_ids
        WHERE EMPRESA_ID = :empresa AND LEFT(TRIM(COMMERCEPLUS_ID), :tamanho) = :prefixo`, { empresa: Number(empresa), tamanho: sku.length + 1, prefixo: `${sku}-` });
    return linhas.map((l) => texto(l.sku));
}

/** Endereço público da API para as fotos, com o /cnpj/<cnpj> das instalações com várias empresas. '' sem ele. */
function basePublica() {
    const bancoEmpresa = require('../../../utils/banco_empresa');
    let url = '';
    try { url = bancoEmpresa.config('COMMERCEPLUS_URL_FOTOS') || bancoEmpresa.config('API_URL_PUBLICA') || ''; } catch (e) { url = process.env.COMMERCEPLUS_URL_FOTOS || process.env.API_URL_PUBLICA || ''; }
    url = texto(url).replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return '';
    let cnpj = '';
    try { cnpj = texto(bancoEmpresa.atual().cnpj).replace(/[^0-9A-Za-z]/g, ''); } catch (e) { cnpj = ''; }
    return `${url}${cnpj ? `/cnpj/${cnpj}` : ''}`;
}

async function peloFtp(conf, sku, fotos, opcoes) {
    const avisos = [];
    const lidas = [];
    const { conteudo } = require('../magento2/fotos');
    for (const f of fotos) {
        try {
            const c = await conteudo(f, opcoes);
            lidas.push({ ...f, buffer: c.mime === 'image/jpeg' ? c.buffer : await require('../../geral/fotos_cadastro').paraJpeg(c.buffer) });
        } catch (e) { avisos.push(e.message); }
    }
    const nomes = nomesArquivos(sku, lidas);
    const urls = [];
    let c = null;
    try {
        c = await (opcoes.conectar || ftp.conectar)(conf.ftpServidor, acessoFtp(conf, opcoes.env));
        for (let k = 0; k < lidas.length; k += 1) {
            try {
                await c.enviar(nomes[k], lidas[k].buffer);
                urls.push(`${enderecoImagens(conf)}/${nomes[k]}`);
            } catch (e) {
                if (!e.codigo) throw e;
                avisos.push(`foto ${lidas[k].seq}: ${e.message}`);
            }
        }
        // Só limpa as antigas quando todas as atuais subiram: uma foto ilegível hoje não apaga a que está na loja
        if (!avisos.length) {
            const outros = await (opcoes.skusParecidos || skusParecidos)(conf.empresaId, sku);
            for (const nome of antigos(sku, await c.listar(), nomes, outros)) await c.apagar(nome);
        }
    } catch (e) {
        avisos.push(e.message);
    } finally {
        if (c) await c.sair();
    }
    return { urls, avisos };
}

/** Fotos de um SKU para o cadastro na loja: { urls: [..], avisos: [..] }. opcoes (testes): { fotos, conectar, lerArquivo, env, base }. */
async function preparar(conf, produto, sku, opcoes = {}) {
    const lista = opcoes.fotos || await require('../magento2/catalogo_dados').fotos(produto);
    if (!lista.length) return { urls: [], avisos: [] };
    if (conf.ftpServidor) return peloFtp(conf, sku, lista, opcoes);
    const base = opcoes.base !== undefined ? opcoes.base : basePublica();
    if (!base) return { urls: [], avisos: ['sem FTP na integração e sem o endereço público da API no servidor (API_URL_PUBLICA): as fotos não foram enviadas'] };
    return { urls: lista.map((f) => `${base}/produto/foto/arquivo/${f.codigo}`), avisos: [] };
}

module.exports = { preparar, testarFtp, enderecoImagens, nomesArquivos, antigos, basePublica };
