const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const configuracao = require('./configuracao');
const arquivo = require('./arquivo');

/*
 * Demander — "pronta entrega" (etapa 4, decisões de 19/12/2026 em docs/integracao_demander/decisoes.md).
 *
 * A Demander envia o pedido (POST, corpo { "arquivo": [linhas 16/17/18 do arquivo, sem o cabeçalho] }) com o usuário e a
 * senha (Basic auth) de Parâmetros > Parâmetros da API, como fazia na ServiceAPI do desktop (uDmService.pas,
 * wsProntaEntrega). O SAX importa o pedido pelas mesmas regras da leitura (pedidos.processarPedido, origem
 * PRONTA_ENTREGA), fatura pela linha de "Faturamento por empresa" (etapa 3) e responde como o desktop:
 *   { retorno: 'NFOK' | 'PEDIDO n IMPORTADO E NÃO FATURADO', xmlnfe (só da nota autorizada), codclientezada, mensagem }.
 *
 * Correções em relação ao desktop:
 *   - só vale parâmetro da API ATIVO, com usuário e senha (senha comparada sem diferença de tempo; o desktop aceitava o
 *     inativo); validade e IPs permitidos do parâmetro, quando a base os tem, também valem;
 *   - a empresa é a ÚNICA com a integração ativa entre as liberadas no parâmetro (o desktop processava o arquivo em
 *     todas); mais de uma → 422 pedindo para restringir o parâmetro;
 *   - status: 401 login, 422 arquivo ou pedido que não entrou (com a pendência), 429 limite, 500 só o inesperado
 *     (o desktop respondia 500 para tudo);
 *   - pedido já importado com erro no faturamento é faturado de novo no reenvio (o desktop só procurava a nota).
 * Vale com "Quem processa" = SAX desktop ou SAX Web (o desktop também processava o arquivo enviado).
 * Dois envios do mesmo pedido ao mesmo tempo esperam um pelo outro. Cada recebimento vai para o log das chamadas
 * (log_demander, origem pronta_entrega), sem a senha e sem o conteúdo.
 */

const LIMITE_MINUTO = Number(process.env.DEMANDER_PRONTA_ENTREGA_LIMITE) || 30;
const LIMITE_FALHAS_IP = 10;
const MAX_LINHAS = 5000;
const ORIGEM_LOG = 'pronta_entrega';

class ErroProntaEntrega extends Error {
    constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const db = () => require('../../../databases/sq_principal');
const bancoEmpresa = () => require('../../../utils/banco_empresa');
const B = (nome) => bancoEmpresa().banco(nome);
const prefixo = () => { try { return bancoEmpresa().prefixo(); } catch (e) { return ''; } };
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const pedidos = () => require('./pedidos');
const faturamento = () => require('./faturamento');
const tokenIntegracao = () => require('../../geral/token_integracao');

// ------------------------------------------------------------------------------------------------- limites

const janelas = new Map();
/** Conta a chamada na janela de 1 minuto; acima do limite devolve os segundos de espera, senão 0. */
function contar(chave, limite) {
    const agora = Date.now();
    let j = janelas.get(chave);
    if (!j || agora - j.inicio >= 60000) { j = { inicio: agora, n: 0 }; janelas.set(chave, j); }
    j.n += 1;
    if (janelas.size > 5000) for (const [k, v] of janelas) if (agora - v.inicio >= 60000) janelas.delete(k);
    return j.n > limite ? Math.max(1, Math.ceil((j.inicio + 60000 - agora) / 1000)) : 0;
}
const ipDe = (ip) => texto(ip).replace(/^::ffff:/i, '');
function bloqueadoPorFalhas(ip) {
    const j = janelas.get(`falha:${prefixo()}:${ipDe(ip)}`);
    if (!j || Date.now() - j.inicio >= 60000 || j.n < LIMITE_FALHAS_IP) return 0;
    return Math.max(1, Math.ceil((j.inicio + 60000 - Date.now()) / 1000));
}

// ------------------------------------------------------------------------------------------------- autenticação

/** "Basic base64(usuario:senha)" → { usuario, senha } ou null. */
function lerBasic(authorization) {
    const m = /^\s*Basic\s+([A-Za-z0-9+/=._-]+)\s*$/i.exec(texto(authorization));
    if (!m) return null;
    let claro;
    try { claro = Buffer.from(m[1], 'base64').toString('utf8'); } catch (e) { return null; }
    const i = claro.indexOf(':');
    if (i < 0) return null;
    return { usuario: claro.slice(0, i).trim(), senha: claro.slice(i + 1).trim() };
}

/** Compara sem diferença de tempo pelo conteúdo (resumos de tamanho fixo). */
function iguais(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb) && String(a) === String(b);
}

const hoje = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dataTexto = (v) => {
    if (!v) return null;
    if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    return texto(v).slice(0, 10);
};

/**
 * Parâmetro da API do usuário e senha do Basic auth. Lança ErroProntaEntrega 401/403/429.
 * Devolve { id, descricao, colaboradorId, todasEmpresas }.
 */
async function autenticar(authorization, ip) {
    const espera = bloqueadoPorFalhas(ip);
    if (espera) throw new ErroProntaEntrega(429, `Muitas tentativas com usuário ou senha inválidos. Tente de novo em ${espera} s.`, { retryAfter: espera });
    const falhou = (mensagem) => {
        contar(`falha:${prefixo()}:${ipDe(ip)}`, LIMITE_FALHAS_IP);
        return new ErroProntaEntrega(401, mensagem, { pedirLogin: true });
    };
    const basic = lerBasic(authorization);
    if (!basic || !basic.usuario || !basic.senha) throw falhou('O parâmetro Authorization (Basic, usuário e senha de Parâmetros > Parâmetros da API) é obrigatório.');
    const linhas = await consultar(`SELECT * FROM ${B('principal')}.parametro_api_sax WHERE USERNAME = :usuario`, { usuario: basic.usuario });
    const reg = linhas.find((l) => texto(l.USERNAME) === basic.usuario && texto(l.PASSWORD) && iguais(texto(l.PASSWORD), basic.senha));
    if (!reg) throw falhou('Usuário ou senha inválidos.');
    if (texto(reg.ATIVO || 'S').toUpperCase() === 'N') throw falhou('O parâmetro da API deste usuário está inativo (Parâmetros > Parâmetros da API).');
    const validade = dataTexto(reg.VALIDADE);
    if (validade && validade < hoje()) throw falhou(`O parâmetro da API deste usuário venceu em ${validade.split('-').reverse().join('/')}.`);
    if (reg.IPS_PERMITIDOS && !tokenIntegracao().ipPermitido(reg.IPS_PERMITIDOS, ip)) {
        throw new ErroProntaEntrega(403, `O IP ${ipDe(ip)} não está liberado no parâmetro da API deste usuário.`);
    }
    const esperaLimite = contar(`ok:${prefixo()}:${reg.ID}`, LIMITE_MINUTO);
    if (esperaLimite) throw new ErroProntaEntrega(429, `Limite de ${LIMITE_MINUTO} envios por minuto atingido. Tente de novo em ${esperaLimite} s.`, { retryAfter: esperaLimite });
    return {
        id: n(reg.ID), descricao: texto(reg.DESCRICAO), colaboradorId: n(reg.COLABORADOR_ID),
        todasEmpresas: texto(reg.PERMITIR_TODAS_EMPRESAS).toUpperCase() === 'S',
    };
}

// ------------------------------------------------------------------------------------------------- empresa

/** Empresas com a integração ativa liberadas no parâmetro (todas ou as de parametro_api_sax_empresas). */
async function empresasDoParametro(parametro) {
    const filtro = parametro.todasEmpresas ? '' : `AND d.EMPRESA_ID IN (SELECT e.EMPRESA_ID FROM ${B('principal')}.parametro_api_sax_empresas e WHERE e.PARAMETRO_API_SAX_ID = :id)`;
    const linhas = await consultar(`SELECT DISTINCT d.EMPRESA_ID AS empresa FROM ${B('principal')}.integracao_demander d
        WHERE d.ATIVO = 'S' ${filtro} ORDER BY d.EMPRESA_ID`, { id: parametro.id });
    return linhas.map((l) => n(l.empresa));
}

/** A empresa do pedido (decisão 3): a única com a integração ativa entre as liberadas no parâmetro. */
async function empresaDoPedido(parametro) {
    const empresas = await empresasDoParametro(parametro);
    if (!empresas.length) {
        throw new ErroProntaEntrega(422, 'Nenhuma empresa liberada neste parâmetro da API tem a integração Demander ativa (Integrações > Demander).');
    }
    if (empresas.length > 1) {
        throw new ErroProntaEntrega(422, `Mais de uma empresa liberada neste parâmetro da API tem a integração Demander ativa (${empresas.join(', ')}): deixe o parâmetro da API usado pela Demander com uma empresa só (Parâmetros > Parâmetros da API).`);
    }
    return empresas[0];
}

// ------------------------------------------------------------------------------------------------- arquivo

/** Corpo { arquivo: [linhas] } → pedidos do arquivo (sem o cabeçalho, como o desktop, que acrescentava um). */
function lerCorpo(corpo) {
    const linhas = corpo && corpo.arquivo;
    if (!Array.isArray(linhas) || !linhas.length) throw new ErroProntaEntrega(422, 'Envie as linhas do pedido em "arquivo" (lista de textos).');
    if (linhas.length > MAX_LINHAS) throw new ErroProntaEntrega(422, `O arquivo tem mais de ${MAX_LINHAS} linhas.`);
    if (linhas.some((l) => typeof l !== 'string' && typeof l !== 'number')) throw new ErroProntaEntrega(422, 'Cada item de "arquivo" deve ser uma linha de texto.');
    let lido;
    try {
        lido = arquivo.ler(linhas.map((l) => String(l)).join('\n'), { semCabecalho: true });
    } catch (erro) {
        throw new ErroProntaEntrega(422, `Arquivo inválido: ${erro.message}`);
    }
    if (!lido.pedidos.length) throw new ErroProntaEntrega(422, 'nenhum registro encontrado (Tabela 16)');
    if (!(lido.pedidos[0].numero > 0)) throw new ErroProntaEntrega(422, 'pedido sem identificador (Tabela 16)');
    return lido.pedidos;
}

// ------------------------------------------------------------------------------------------------- fila por pedido

const filas = new Map();
/** Executa fn depois do envio anterior do mesmo pedido (decisão 5: esperam um pelo outro). */
async function naFila(chave, fn) {
    const anterior = filas.get(chave) || Promise.resolve();
    let liberar;
    const minha = new Promise((r) => { liberar = r; });
    const encadeada = anterior.then(() => minha);
    filas.set(chave, encadeada);
    await anterior.catch(() => {});
    try {
        return await fn();
    } finally {
        liberar();
        if (filas.get(chave) === encadeada) filas.delete(chave);
    }
}

// ------------------------------------------------------------------------------------------------- resposta

async function registroDo(empresaId, numero) {
    const [l] = await consultar(`SELECT p.ID, p.NUMERO, p.SITUACAO, p.PENDENCIA, p.MENSAGEM, p.PEDIDO_ID, p.NOTA_ID, p.FATURAMENTO, p.FATURAMENTO_MENSAGEM,
            o.SITUACAO AS PEDIDO_SITUACAO, o.CLIENTE AS PEDIDO_CLIENTE
        FROM ${B('principal')}.pedido_demander p LEFT JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID
        WHERE p.EMPRESA_ID = :empresa AND p.NUMERO = :numero`, { empresa: empresaId, numero });
    return l || null;
}

/** Nota do pedido: a gravada pela integração ou, como o desktop, a última nota (não cancelada) do pedido. */
async function notaDoPedido(registro) {
    if (n(registro.NOTA_ID)) return n(registro.NOTA_ID);
    const [l] = await consultar(`SELECT MAX(N.CODIGO) AS nota FROM ${B('principal')}.cad_nf N
        WHERE IFNULL(N.SITUACAO_NFE, '') <> 'C' AND (N.PEDIDO = :pedido
            OR N.CODIGO IN (SELECT PN.NF FROM ${B('principal')}.pedidos_nf PN WHERE PN.PEDIDO = :pedido AND PN.COMP_VEND = 'V'))`, { pedido: n(registro.PEDIDO_ID) });
    return n(l && l.nota);
}

/** XML da nota só quando autorizada (decisão 8). */
async function xmlAutorizado(notaId) {
    try {
        const doc = await require('../../fiscal/sysnf/roteador').documento(notaId);
        if (!doc || doc.situacao !== 'A') return '';
        const [x] = await consultar(`SELECT XML_NFE FROM ${B('principal')}.xml_fatur WHERE FATUR = :f ORDER BY CODIGO DESC LIMIT 1`, { f: notaId });
        return texto(x && x.XML_NFE);
    } catch (e) {
        return '';
    }
}

function motivoSemNota(registro, linhaFaturamento) {
    if (texto(registro.FATURAMENTO_MENSAGEM)) return texto(registro.FATURAMENTO_MENSAGEM);
    if (texto(registro.PEDIDO_SITUACAO) === 'EA') return 'O pedido entrou no MaestriaTech como orçamento: só o pedido aprovado é faturado.';
    if (!['AI', 'AP'].includes(texto(registro.PEDIDO_SITUACAO))) return `O pedido está na situação ${texto(registro.PEDIDO_SITUACAO) || 'desconhecida'} no MaestriaTech: só o pedido aprovado é faturado.`;
    if (!linhaFaturamento) return 'A empresa não está em "Faturamento por empresa" na tela da integração Demander: o pedido não é faturado automaticamente.';
    return 'O pedido não foi faturado.';
}

// ------------------------------------------------------------------------------------------------- recebimento

/**
 * Recebe um envio da Demander. opcoes: { authorization, corpo, ip }.
 * Devolve { status, corpo } (o controller só repassa). Erros previstos voltam como ErroProntaEntrega.
 */
async function receber({ authorization, corpo, ip }) {
    const parametro = await autenticar(authorization, ip);
    const lista = lerCorpo(corpo);
    const empresaId = await empresaDoPedido(parametro);
    const conf = await configuracao.configuracao(empresaId);
    if (!conf || !conf.ativo) throw new ErroProntaEntrega(422, 'A integração Demander desta empresa está desligada.');

    const req = {
        userId: parametro.colaboradorId, headers: {}, ip: ipDe(ip), restrito: true,
        origemAuditoria: `SAXWEB DEMANDER PRONTA ENTREGA (parâmetro da API ${parametro.id})`,
    };
    const ctx = { req, origem: 'PRONTA_ENTREGA' };

    let resposta = null;
    for (const [i, p] of lista.entries()) {
        const r = await naFila(`${prefixo()}:${empresaId}:${p.numero}`, async () => {
            await pedidos().processarPedido(conf, p, ctx);
            let registro = await registroDo(empresaId, p.numero);
            // Decisão 6: o reenvio fatura de novo o pedido que ficou com erro no faturamento
            if (registro && n(registro.PEDIDO_ID) && !n(registro.NOTA_ID) && registro.FATURAMENTO === 'ERRO_FATURAMENTO'
                && ['AI', 'AP'].includes(texto(registro.PEDIDO_SITUACAO))) {
                await faturamento().faturar(conf, registro.ID, { req, automatico: true }).catch((erro) => console.error(`[demander] pronta entrega, faturar ${p.numero}:`, erro && erro.message));
                registro = await registroDo(empresaId, p.numero);
            }
            return registro;
        });
        if (i === 0) resposta = { numero: p.numero, registro: r };
    }

    const { numero, registro } = resposta;
    if (!registro || !n(registro.PEDIDO_ID)) {
        const motivo = texto(registro && (registro.PENDENCIA || registro.MENSAGEM)) || 'O pedido não entrou no MaestriaTech.';
        return { status: 422, empresaId, corpo: { retorno: `pedido ${numero} não encontrado/integrado`, mensagem: motivo } };
    }
    const notaId = await notaDoPedido(registro);
    const corpoResposta = { retorno: notaId ? 'NFOK' : `PEDIDO ${numero} IMPORTADO E NÃO FATURADO` };
    if (notaId) {
        const xml = await xmlAutorizado(notaId);
        if (xml) corpoResposta.xmlnfe = xml;
        else corpoResposta.mensagem = 'A nota fiscal foi gerada, mas ainda não está autorizada na SEFAZ: o XML não foi enviado.';
        if (registro.FATURAMENTO === 'ERRO_TRANSMISSAO' && texto(registro.FATURAMENTO_MENSAGEM)) corpoResposta.mensagem = texto(registro.FATURAMENTO_MENSAGEM);
    } else {
        corpoResposta.mensagem = motivoSemNota(registro, await faturamento().linhaDaEmpresa(conf));
    }
    if (n(registro.PEDIDO_CLIENTE)) corpoResposta.codclientezada = n(registro.PEDIDO_CLIENTE);
    return { status: 200, empresaId, corpo: corpoResposta };
}

/** Grava o recebimento no log das chamadas (sem senha e sem conteúdo). */
function registrarLog({ empresaId = 0, status, duracaoMs, resumo = null }) {
    require('./log').registrar({ empresaId, metodo: 'POST', caminho: '/pronta-entrega (recebido)', status, duracaoMs, origem: ORIGEM_LOG, erro: resumo });
}

/** Para o cartão da tela: parâmetros da API que podem enviar (ativos, com usuário e senha, com a empresa liberada) e o último recebimento. */
async function situacaoDaEmpresa(empresaId) {
    let parametros = [];
    try {
        const linhas = await consultar(`SELECT * FROM ${B('principal')}.parametro_api_sax WHERE IFNULL(USERNAME, '') <> '' AND IFNULL(PASSWORD, '') <> ''`);
        for (const l of linhas) {
            if (texto(l.ATIVO || 'S').toUpperCase() === 'N') continue;
            const p = { id: n(l.ID), todasEmpresas: texto(l.PERMITIR_TODAS_EMPRESAS).toUpperCase() === 'S' };
            const empresas = await empresasDoParametro(p);
            if (!empresas.includes(n(empresaId))) continue;
            parametros.push({ id: p.id, descricao: texto(l.DESCRICAO), usuario: texto(l.USERNAME), empresas_ativas: empresas.length });
        }
    } catch (e) {
        parametros = [];
    }
    let ultimo = null;
    try {
        const [l] = await consultar(`SELECT DATE_FORMAT(DATA, '%Y-%m-%d %H:%i:%s') AS data, STATUS AS status, RESUMO AS resumo FROM ${B('xlog')}.log_demander
            WHERE ORIGEM = :origem AND EMPRESA_ID = :empresa ORDER BY ID DESC LIMIT 1`, { origem: ORIGEM_LOG, empresa: n(empresaId) });
        if (l) ultimo = { data: l.data, status: n(l.status), resumo: texto(l.resumo) };
    } catch (e) { ultimo = null; }
    const [q] = await consultar(`SELECT COUNT(*) AS qtd FROM ${B('principal')}.pedido_demander WHERE EMPRESA_ID = :empresa AND ORIGEM = 'PRONTA_ENTREGA'`, { empresa: n(empresaId) }).catch(() => [{ qtd: 0 }]);
    return { parametros, ultimo_recebimento: ultimo, pedidos_recebidos: n(q && q.qtd) };
}

module.exports = {
    receber, registrarLog, situacaoDaEmpresa, autenticar, lerBasic, lerCorpo, empresaDoPedido, naFila, ErroProntaEntrega, LIMITE_MINUTO, ORIGEM_LOG,
    _janelas: janelas,
};
