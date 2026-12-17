const { QueryTypes } = require('sequelize');

/*
 * Loja Integrada — log das chamadas à loja (${DB_PREFIX}_xlog.log_lojaintegrada). Grava método, caminho (sem a URL da loja e sem
 * a query, que leva as chaves de acesso), status, duração, tentativa e um resumo do erro com dados pessoais
 * mascarados. Nunca grava as chaves, cabeçalhos nem corpo. Falha no log não derruba a chamada.
 * Retenção: apaga o que passar de DIAS_RETENCAO dias (no máximo uma vez por hora por base).
 */

const DIAS_RETENCAO = Number(process.env.LOJAINTEGRADA_LOG_DIAS) || 30;
const limpezas = new Map(); // prefixo → instante da última limpeza

/** Tira dados pessoais e segredos de um texto: e-mail, CPF/CNPJ/telefone (sequências longas de dígitos), tokens. */
function mascarar(texto) {
    return String(texto ?? '')
        .replace(/(Bearer|OAuth)\s+[^\s,"]+/gi, '$1 ***')
        .replace(/(chave_api|chave_aplicacao|oauth_[a-z_]+|token|secret|senha|password)(["']?\s*[:=]\s*["']?)[^\s,"'&}]+/gi, '$1$2***')
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, (e) => `${e[0]}***@***`)
        .replace(/\d[\d.\-/ ]{9,}\d/g, (d) => `${d.replace(/\D/g, '').slice(0, 2)}***`)
        .slice(0, 500);
}

/** Caminho para o log: sem a URL base e sem a query (só "?…" quando havia filtros). */
function rotaDoLog(caminho) {
    const [rota, query] = String(caminho || '').split('?');
    return `${rota.slice(0, 240)}${query ? '?…' : ''}`;
}

function conexoes() {
    return { db: require('../../../databases/sq_principal'), bancoEmpresa: require('../../../utils/banco_empresa') };
}

/** Grava uma linha (assíncrono, erros só no console). */
async function registrar({ empresaId = 0, metodo = '', caminho = '', status = 0, duracaoMs = 0, tentativa = 1, origem = null, erro = null }) {
    try {
        const { db, bancoEmpresa } = conexoes();
        const XLOG = bancoEmpresa.banco('xlog');
        await db.query(`INSERT INTO ${XLOG}.log_lojaintegrada (EMPRESA_ID, DATA, METODO, ROTA, STATUS, DURACAO_MS, TENTATIVA, ORIGEM, RESUMO)
            VALUES (:empresa, NOW(), :metodo, :rota, :status, :duracao, :tentativa, :origem, :resumo)`, {
            type: QueryTypes.INSERT,
            replacements: {
                empresa: Number(empresaId) || 0, metodo: String(metodo).toUpperCase().slice(0, 7), rota: rotaDoLog(caminho),
                status: Number(status) || 0, duracao: Math.round(Number(duracaoMs) || 0), tentativa: Math.min(255, Number(tentativa) || 1),
                origem: origem ? String(origem).slice(0, 30) : null, resumo: erro ? mascarar(erro) : null,
            },
        });
        await limparAntigos(db, bancoEmpresa);
    } catch (e) {
        console.error('[lojaintegrada] log das chamadas:', e.message);
    }
}

async function limparAntigos(db, bancoEmpresa) {
    const prefixo = bancoEmpresa.prefixo();
    const ultima = limpezas.get(prefixo) || 0;
    if (Date.now() - ultima < 3600000) return;
    limpezas.set(prefixo, Date.now());
    await db.query(`DELETE FROM ${bancoEmpresa.banco('xlog')}.log_lojaintegrada WHERE DATA < DATE_SUB(NOW(), INTERVAL ${DIAS_RETENCAO} DAY)`, { type: QueryTypes.DELETE });
}

module.exports = { registrar, mascarar, rotaDoLog, DIAS_RETENCAO };
