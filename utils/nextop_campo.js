const { QueryTypes } = require('sequelize');
const db_principal = require('../databases/sq_principal');
const bancoEmpresa = require('./banco_empresa');
const filiais = require('./filiais_usuario');

/*
 * Campo "Espécie na Nextop" do tipo de pagamento/recebimento (financeiro.tip_rece.ESPECIE_PAGAMENTO_NEXTOP, do SAX
 * desktop): como o pagamento aparece no monitoramento da Nextop quando o SAX PDV fecha o cupom. Só aparece (cadastro,
 * coluna da grid e filtro avançado) quando a Nextop está ligada em alguma empresa liberada ao usuário (regra dos campos
 * de integração do CLAUDE.md, como o ProJuris em utils/projuris_campo.js).
 *
 * O campo só é gravado quando vem no corpo (especie_nextop): telas e chamadas que não o enviam mantêm o valor gravado.
 */

const ROTULO = 'Espécie na Nextop';
// Valores do enum do desktop (uEnumEspeciePagamentoNextop.pas); o desktop grava '99' por padrão
const ESPECIES = {
    1: 'Dinheiro', 2: 'Cartão próprio', 3: 'Cartão de terceiros', 4: 'Cheque à vista', 5: 'Cheque pré-datado',
    6: 'Ticket / vale', 7: 'Contra vale', 99: 'Personalizado',
};
const PADRAO = '99';

const P = () => bancoEmpresa.prefixo();
const semEstrutura = (e) => /ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR|doesn't exist|Unknown column/i
    .test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`);

/** especie_nextop do corpo → { veio, valor, problema } (veio false: não gravar). Vazio volta ao padrão (99). */
function doCorpo(body) {
    if (!body || !Object.prototype.hasOwnProperty.call(body, 'especie_nextop')) return { veio: false, valor: null, problema: null };
    const bruto = String(body.especie_nextop ?? '').trim();
    const t = /^\d+$/.test(bruto) ? String(Number(bruto)) : bruto;
    if (!t) return { veio: true, valor: PADRAO, problema: null };
    if (!ESPECIES[t]) {
        return { veio: true, valor: null, problema: `${ROTULO}: escolha uma das espécies (${Object.entries(ESPECIES).map(([k, v]) => `${k} - ${v}`).join(', ')})` };
    }
    return { veio: true, valor: t, problema: null };
}

/** Empresas com a Nextop ligada (integracao_nextop.ATIVO = 'S'); base sem a tabela: nenhuma. */
async function empresasAtivas() {
    try {
        const linhas = await db_principal.query(`SELECT DISTINCT EMPRESA_ID e FROM ${P()}_principal.integracao_nextop WHERE ATIVO = 'S'`,
            { type: QueryTypes.SELECT });
        return linhas.map((l) => Number(l.e)).filter(Boolean);
    } catch (e) {
        if (semEstrutura(e)) return [];
        throw e;
    }
}

/** Alguma empresa liberada ao usuário tem a Nextop ligada. */
async function integracaoAtiva(req) {
    const ativas = await empresasAtivas();
    if (!ativas.length) return false;
    const permitidas = await filiais.permitidas(req);
    return ativas.some((e) => permitidas === null || permitidas.includes(e));
}

/** Para o `permitido` dos catálogos: itens com `nextop: true` só com a integração ligada. */
async function permitido(req) {
    const ativa = await integracaoAtiva(req).catch(() => false);
    return (chave, c) => ativa || !(c && c.nextop);
}

const texto = (v) => (ESPECIES[String(v ?? '').trim()] ? `${String(v).trim()} - ${ESPECIES[String(v).trim()]}` : '');

/* Leitura e gravação fora do model: base com desktop antigo pode não ter a coluna (aí fica sem o campo). */
async function ler(db, tabela, chave, id) {
    try {
        const [l] = await db.query(`SELECT ESPECIE_PAGAMENTO_NEXTOP AS v FROM ${tabela} WHERE ${chave} = :id LIMIT 1`, { type: QueryTypes.SELECT, replacements: { id } });
        return l && l.v !== null && l.v !== undefined ? String(l.v) : null;
    } catch (e) {
        if (semEstrutura(e)) return null;
        throw e;
    }
}

async function gravar(db, tabela, chave, id, valor) {
    try {
        await db.query(`UPDATE ${tabela} SET ESPECIE_PAGAMENTO_NEXTOP = :v WHERE ${chave} = :id`, { type: QueryTypes.UPDATE, replacements: { id, v: valor || PADRAO } });
        return true;
    } catch (e) {
        if (semEstrutura(e)) { console.warn(`${tabela} sem a coluna ESPECIE_PAGAMENTO_NEXTOP: a espécie da Nextop não foi gravada.`); return false; }
        throw e;
    }
}

module.exports = { ROTULO, ESPECIES, PADRAO, doCorpo, empresasAtivas, integracaoAtiva, permitido, texto, ler, gravar };
