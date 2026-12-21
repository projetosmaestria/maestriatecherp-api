const { QueryTypes } = require('sequelize');
const db_principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Datafrete — configuração por empresa (tabela do SAX desktop ${DB_PREFIX}_principal.integracao_datafrete, uma linha
 * por empresa; uParametrosIntegracaoDatafrete.pas). O token nunca sai desta camada para as telas.
 *
 *   await configuracao.daEmpresa(empresaId)   // { id, empresaId, ativo, url, token, larguraId, alturaId, comprimentoId, sku, ordem, unidade } | null
 *   await configuracao.ativas()               // mesmas configurações, só as ligadas (ATIVO = 'S'), por empresa
 */

const SKUS = ['CODIGO', 'IDENTIFICACAO_1', 'IDENTIFICACAO_2'];
const ORDENS = ['MENOR_VALOR', 'MENOR_PRAZO'];
const UNIDADES = ['CENTIMETRO', 'METRO'];

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => Number(v) > 0 ? Number(v) : 0;

/** Linha do banco → configuração (valores fora das listas voltam ao padrão do desktop). */
function paraConfiguracao(l) {
    if (!l) return null;
    return {
        id: Number(l.ID),
        empresaId: Number(l.EMPRESA_ID),
        ativo: l.ATIVO === 'S' ? 'S' : 'N',
        url: texto(l.URL).replace(/\/+$/, ''),
        token: texto(l.TOKEN),
        larguraId: inteiro(l.CARACTERISTICA_LARGURA_ID),
        alturaId: inteiro(l.CARACTERISTICA_ALTURA_ID),
        comprimentoId: inteiro(l.CARACTERISTICA_COMPRIMENTO_ID),
        sku: SKUS.includes(l.SKU_PRODUTO) ? l.SKU_PRODUTO : 'CODIGO',
        ordem: ORDENS.includes(l.CONSULTA_FRETE) ? l.CONSULTA_FRETE : 'MENOR_VALOR',
        unidade: UNIDADES.includes(l.CARACTERISTICA_UNIDADEMEDIDA) ? l.CARACTERISTICA_UNIDADEMEDIDA : 'CENTIMETRO',
    };
}

/** Linha crua da empresa (com o token) ou null. Havendo mais de uma, vale a primeira, como no desktop. */
async function linhaDaEmpresa(empresaId, transaction) {
    const [linha] = await db_principal.query(`
        SELECT * FROM ${P()}_principal.integracao_datafrete WHERE EMPRESA_ID = :empresaId ORDER BY ID LIMIT 1
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) || 0 }, transaction });
    return linha || null;
}

async function daEmpresa(empresaId) {
    return paraConfiguracao(await linhaDaEmpresa(empresaId));
}

/** Configurações ligadas, uma por empresa (a primeira de cada), em ordem de empresa. Sem a tabela: lista vazia. */
async function ativas() {
    try {
        const linhas = await db_principal.query(`
            SELECT d.* FROM ${P()}_principal.integracao_datafrete d
             WHERE d.ATIVO = 'S'
               AND d.ID = (SELECT MIN(d2.ID) FROM ${P()}_principal.integracao_datafrete d2 WHERE d2.EMPRESA_ID = d.EMPRESA_ID)
             ORDER BY d.EMPRESA_ID
        `, { type: QueryTypes.SELECT });
        return linhas.map(paraConfiguracao);
    } catch (e) {
        if (/doesn't exist|ER_NO_SUCH_TABLE/i.test(String(e.message) + String(e.original && e.original.code))) return [];
        throw e;
    }
}

module.exports = { SKUS, ORDENS, UNIDADES, paraConfiguracao, linhaDaEmpresa, daEmpresa, ativas };
