const { QueryTypes } = require('sequelize');
const instalados = require('./modulos_instalados');
const bancoEmpresa = require('./banco_empresa');

/*
 * Pendências de integração dos módulos contratados à parte (instalados ao lado da API, ver utils/modulos_instalados.js),
 * na mesma fila do SAX desktop (${DB_PREFIX}_principal.pendencias_integracao) e na mesma tela (Parâmetros > Integrações >
 * Pendências de integração, controllers/geral/pendencias_integracao.js).
 *
 * O módulo declara no api/modulo.js:
 *
 *   pendencias: {
 *     api: 'EXEMPLO',                  // valor da coluna API (o script do módulo acrescenta o valor ao fim da lista)
 *     nome: 'Exemplo',                 // nome da integração na tela
 *     objetos: { PEDIDO_VENDA: 'Pedido do Exemplo' },   // nomes dos tipos de registro (opcional)
 *     permissoes: {                    // códigos que liberam cada ação na tela (qualquer um deles basta)
 *       consultar: ['9999.01'], reprocessar: ['9999.02'], excluir: ['9999.03'],
 *       caminho: 'Aba Exemplo &gt; ...',                  // caminho da liberação para a mensagem 403
 *     },
 *     reprocessar: async (req, linhas) => ({ enviadas, erros, itens: [{ id, ok, mensagem }] }),  // opcional
 *     aoExcluir: async (req, linhas) => {},                // opcional, antes de apagar as linhas
 *   }
 *
 * Gravar e apagar (o módulo chama, na transação dele quando houver):
 *   registrar({ api, objeto, idObjeto, empresa, valor, resultado, conteudo, prioridade }, t)  idempotente pela chave única
 *       da tabela (OBJETO, ID_OBJETO, EMPRESA_ID, VALOR, tabela_preco_id, API): de novo, só atualiza o resultado e a data
 *   apagar({ api, objeto, idObjeto, empresa, valor }, t)   remove a pendência resolvida
 * A coluna OBJETO é a lista fixa do desktop: use um dos valores dela (ex.: PEDIDO_VENDA, PRODUTO, STATUS_PEDIDO).
 */

const texto = (v) => String(v ?? '').trim();

/**
 * Integrações da própria API tratadas pela mesma tela (embutida: true; as pendências delas vêm também do desktop).
 * Carregadas sob demanda para não pesar no início da API.
 */
const EMBUTIDAS = [
    () => require('../services/logistica/datafrete/fila').pendencias,
];

/** Definições das pendências dos módulos instalados e das embutidas, por código da API: { EXEMPLO: { ...pendencias, modulo } }. */
function definicoes() {
    const mapa = {};
    for (const carregar of EMBUTIDAS) {
        const p = carregar();
        mapa[texto(p.api).toUpperCase()] = { ...p, api: texto(p.api).toUpperCase(), objetos: p.objetos || {}, permissoes: p.permissoes || {}, modulo: null };
    }
    for (const modulo of instalados.listar()) {
        const p = modulo.pendencias;
        if (!p || !texto(p.api)) continue;
        const api = texto(p.api).toUpperCase();
        mapa[api] = { ...p, api, nome: p.nome || modulo.rotulo, objetos: p.objetos || {}, permissoes: p.permissoes || {}, modulo };
    }
    return mapa;
}

const porApi = (api) => definicoes()[texto(api).toUpperCase()] || null;

/** Códigos de permissão de uma ação em todos os módulos ([] sem módulos). */
function codigos(acao) {
    return Object.values(definicoes()).flatMap((d) => (Array.isArray(d.permissoes[acao]) ? d.permissoes[acao] : []));
}

function conexao(t) {
    return (t && t.sequelize) || require('../databases/sq_principal');
}

const agora = () => {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/** Grava (ou atualiza) a pendência. resultado vazio = aguardando; com texto = erro. */
async function registrar({ api, objeto, idObjeto, empresa, valor = '', resultado = '', conteudo = null, prioridade = 1 }, t = null) {
    const codigo = texto(api).toUpperCase();
    if (!porApi(codigo)) throw new Error(`Integração ${codigo || '(vazia)'} não declarada por nenhum módulo instalado.`);
    const P = bancoEmpresa.banco('principal');
    const quando = agora();
    await conexao(t).query(`INSERT INTO ${P}.pendencias_integracao (OBJETO, ID_OBJETO, DATA_CADASTRO, ID_USUARIO, DATA_INTEGRACAO, API, RESULTADO, PRIORIDADE, EMPRESA_ID, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES (:objeto, :idObjeto, :agora, NULL, :agora, :api, :resultado, :prioridade, :empresa, :valor, 0, :json)
        ON DUPLICATE KEY UPDATE DATA_INTEGRACAO = VALUES(DATA_INTEGRACAO), RESULTADO = VALUES(RESULTADO), CONTEUDO_JSON = VALUES(CONTEUDO_JSON)`, {
        replacements: {
            objeto: texto(objeto), idObjeto: Number(idObjeto) || 0, agora: quando, api: codigo, resultado: texto(resultado).slice(0, 2000) || null,
            prioridade: Number(prioridade) || 1, empresa: Number(empresa) || null, valor: texto(valor).slice(0, 20),
            json: JSON.stringify({ origem: 'SAXWEB', ...(conteudo || {}) }),
        },
        type: QueryTypes.INSERT,
        transaction: t || undefined,
    });
}

/** Apaga a pendência (resolvida). */
async function apagar({ api, objeto, idObjeto, empresa, valor = '' }, t = null) {
    const P = bancoEmpresa.banco('principal');
    await conexao(t).query(`DELETE FROM ${P}.pendencias_integracao WHERE API = :api AND OBJETO = :objeto AND ID_OBJETO = :idObjeto AND EMPRESA_ID <=> :empresa AND VALOR = :valor`, {
        replacements: { api: texto(api).toUpperCase(), objeto: texto(objeto), idObjeto: Number(idObjeto) || 0, empresa: Number(empresa) || null, valor: texto(valor).slice(0, 20) },
        type: QueryTypes.DELETE,
        transaction: t || undefined,
    });
}

module.exports = { definicoes, porApi, codigos, registrar, apagar };
