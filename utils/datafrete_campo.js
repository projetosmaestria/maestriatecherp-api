const { QueryTypes } = require('sequelize');
const publico = require('../databases/sq_publico');
const bancoEmpresa = require('./banco_empresa');
const filiais = require('./filiais_usuario');
const configuracao = require('../services/logistica/datafrete/configuracao');

/*
 * Campo "Código no Datafrete" do cadastro de fornecedores (aba Datafrete do desktop, u_cadastrofornecedor.pas):
 * cad_forn.DATAFRETE_ID, o código da tabela da transportadora na Datafrete (cod_tabela da cotação). É por ele que a
 * opção de frete escolhida vira a transportadora do pedido.
 *
 * Só aparece (cadastro, coluna da grid e filtro avançado) quando alguma empresa liberada ao usuário tem a integração
 * ligada, como a aba do desktop. É gravado só quando vem no corpo (datafrete_id): vazio ou 0 grava NULL. O mesmo código
 * em dois fornecedores é recusado (a cotação não saberia qual transportadora escolher).
 */

const ROTULO = 'Código no Datafrete';
const P = () => bancoEmpresa.prefixo();
const sel = (sql, replacements) => publico.query(sql, { type: QueryTypes.SELECT, replacements });
const colunaFaltando = (e) => /Unknown column|ER_BAD_FIELD_ERROR/i.test(String((e && e.original && e.original.code) || '') + String((e && e.message) || ''));

/** datafrete_id do corpo → { veio, valor, problema } (veio false: não gravar). Tira o campo do corpo. */
function doCorpo(body) {
    if (!body || !Object.prototype.hasOwnProperty.call(body, 'datafrete_id')) return { veio: false, valor: null, problema: null };
    const t = String(body.datafrete_id ?? '').trim();
    delete body.datafrete_id;
    if (!t || t === '0') return { veio: true, valor: null, problema: null };
    if (!/^\d{1,9}$/.test(t)) return { veio: true, valor: null, problema: `${ROTULO}: informe só números (o código da transportadora na Datafrete)` };
    return { veio: true, valor: Number(t), problema: null };
}

/** Alguma empresa liberada ao usuário tem a Datafrete ligada. */
async function integracaoAtiva(req) {
    const ativas = await configuracao.ativas();
    if (!ativas.length) return false;
    const permitidas = await filiais.permitidas(req);
    return ativas.some((a) => permitidas === null || permitidas.includes(a.empresaId));
}

/** Para o `permitido` dos catálogos: itens `datafrete: true` só com a integração ativa (falha = escondido). */
async function permitido(req) {
    const ativa = await integracaoAtiva(req).catch(() => false);
    return (chave, c) => ativa || !(c && c.datafrete);
}

async function ler(codigo) {
    try {
        const [l] = await sel(`SELECT DATAFRETE_ID v FROM ${P()}_publico.cad_forn WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
        return l && Number(l.v) > 0 ? Number(l.v) : null;
    } catch (e) {
        if (colunaFaltando(e)) return null;
        throw e;
    }
}

/** Outro fornecedor com o mesmo código (mensagem) ou null. */
async function repetido(valor, codigo) {
    if (!valor) return null;
    try {
        const [o] = await sel(`SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome
                                 FROM ${P()}_publico.cad_forn WHERE DATAFRETE_ID = :valor AND CODIGO <> :codigo ORDER BY CODIGO LIMIT 1`,
        { valor, codigo: Number(codigo) || 0 });
        return o ? `${ROTULO}: o código ${valor} já está no fornecedor ${o.codigo} - ${o.nome}. Cada transportadora da Datafrete fica em um só fornecedor.` : null;
    } catch (e) {
        if (colunaFaltando(e)) return null;
        throw e;
    }
}

async function gravar(codigo, valor) {
    try {
        await publico.query(`UPDATE ${P()}_publico.cad_forn SET DATAFRETE_ID = :valor WHERE CODIGO = :codigo`,
            { type: QueryTypes.UPDATE, replacements: { valor: valor || null, codigo: Number(codigo) || 0 } });
    } catch (e) {
        if (!colunaFaltando(e)) throw e;
    }
}

module.exports = { ROTULO, doCorpo, integracaoAtiva, permitido, ler, repetido, gravar };
