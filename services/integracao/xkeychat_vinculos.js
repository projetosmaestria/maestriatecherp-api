const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Campos do XKEYchat nos cadastros (fora dos models: as colunas são do SAX desktop ou do script_xkeychat.sql e uma base
 * sem elas continua funcionando — leitura vazia, gravação ignorada):
 *   cliente       publico.cad_clie.NAO_RECEBER_WHATSAPP (S/N)       "Não receber mensagens por WhatsApp"
 *   colaborador   publico.cad_vend.HELENA_ID / CARTEIRA_HELENA_ID   atendente e carteira no XKEYchat
 *   departamento  principal.departamento.HELENA_ID                  equipe no XKEYchat
 * O campo só é gravado quando vem no corpo da requisição (telas que não o enviam não apagam o valor).
 */

const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const colunaFaltando = (e) => /Unknown column|ER_BAD_FIELD_ERROR/i.test(String((e && e.original && e.original.code) || '') + String((e && e.message) || ''));
const veio = (body, campo) => !!body && Object.prototype.hasOwnProperty.call(body, campo);
const ID = /^[\w-]{1,64}$/;

async function ler(sql, repl) {
    try { const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: repl }); return l || null; } catch (e) { if (colunaFaltando(e)) return null; throw e; }
}
async function gravar(sql, repl) {
    try { await db_principal.query(sql, { replacements: repl }); return true; } catch (e) { if (colunaFaltando(e)) return false; throw e; }
}

// ------------------------------------------------------------------------------------------------ cliente

const ROTULO_OPT_OUT = 'Não receber mensagens por WhatsApp';

async function lerCliente(codigo) {
    const l = await ler(`SELECT NAO_RECEBER_WHATSAPP v FROM ${P()}_publico.cad_clie WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return l && l.v === 'S' ? 'S' : 'N';
}
/** nao_receber_whatsapp do corpo → { veio, valor }. */
const optOutDoCorpo = (body) => (veio(body, 'nao_receber_whatsapp') ? { veio: true, valor: body.nao_receber_whatsapp === 'S' || body.nao_receber_whatsapp === true ? 'S' : 'N' } : { veio: false });
const gravarCliente = (codigo, valor) => gravar(`UPDATE ${P()}_publico.cad_clie SET NAO_RECEBER_WHATSAPP = :v WHERE CODIGO = :c`, { v: valor === 'S' ? 'S' : 'N', c: Number(codigo) || 0 });

// -------------------------------------------------------------------------------------------- colaborador

const ROTULOS_COLABORADOR = { xkeychat_atendente: 'Atendente no MaestriaTech Chat', xkeychat_carteira: 'Carteira no MaestriaTech Chat' };

async function lerColaborador(codigo) {
    const l = await ler(`SELECT CONVERT(HELENA_ID USING utf8) a, CONVERT(CARTEIRA_HELENA_ID USING utf8) c FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, { c: Number(codigo) || 0 });
    return { xkeychat_atendente: texto(l && l.a), xkeychat_carteira: texto(l && l.c) };
}
/** xkeychat_atendente / xkeychat_carteira do corpo → { campos: { HELENA_ID?, CARTEIRA_HELENA_ID? }, problema }. */
function colaboradorDoCorpo(body) {
    const campos = {};
    let problema = null;
    for (const [campo, coluna] of [['xkeychat_atendente', 'HELENA_ID'], ['xkeychat_carteira', 'CARTEIRA_HELENA_ID']]) {
        if (!veio(body, campo)) continue;
        const v = texto(body[campo]);
        if (v && !ID.test(v)) problema = `${ROTULOS_COLABORADOR[campo]}: escolha um item da lista do MaestriaTech Chat.`;
        else campos[coluna] = v || null;
    }
    return { campos, problema };
}
async function gravarColaborador(codigo, campos) {
    const colunas = Object.keys(campos);
    if (!colunas.length) return false;
    return gravar(`UPDATE ${P()}_publico.cad_vend SET ${colunas.map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { ...campos, codigo: Number(codigo) || 0 });
}

// ------------------------------------------------------------------------------------------- departamento

async function lerDepartamento(codigo) {
    const l = await ler(`SELECT CONVERT(HELENA_ID USING utf8) e FROM ${P()}_principal.departamento WHERE ID = :c`, { c: Number(codigo) || 0 });
    return texto(l && l.e);
}
async function gravarDepartamento(codigo, equipe) {
    return gravar(`UPDATE ${P()}_principal.departamento SET HELENA_ID = :e WHERE ID = :c`, { e: texto(equipe) || null, c: Number(codigo) || 0 });
}

module.exports = {
    ROTULO_OPT_OUT, ROTULOS_COLABORADOR, lerCliente, optOutDoCorpo, gravarCliente, lerColaborador, colaboradorDoCorpo, gravarColaborador, lerDepartamento, gravarDepartamento,
};
