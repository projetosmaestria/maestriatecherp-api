const { QueryTypes } = require('sequelize');
const anuncios = require('./anuncios');

/*
 * Tray — estoque dos anúncios (decisões 11 e 13).
 *
 * Pendências ESTOQUE_PRODUTO (ID_OBJETO = produto) e ESTOQUE_PADRONIZADO (ID_OBJETO = kit; só da web: o desktop não enviava o
 * estoque do kit). O envio manda sempre o saldo ATUAL.
 *
 * Quantidade de cada anúncio:
 *   saldo FIXO       o valor informado no vínculo;
 *   CALCULADO        soma, pelos setores de estoque da integração (integracao_tray_setor_estoq), do cálculo escolhido
 *                    (ESTOQUE_ATUAL, ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO), menos a margem de segurança do vínculo.
 * Negativo vira 0 e a quantidade vai inteira (truncada), como o desktop. Sem setor configurado nada é enviado: enviar 0
 * zeraria a loja. Kit: menor parte inteira de saldo do item ÷ quantidade do item. O produto pai da grade não recebe estoque
 * (o desktop mandava 0 e a loja mostrava o produto como esgotado): o estoque é o das variações.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

class ErroEstoque extends Error {
    constructor(mensagem, { configuracao = false } = {}) { super(mensagem); this.configuracao = configuracao; }
}

/** Fórmula a passar ao getEstoqueReal (null = a do sistema). */
function formulaDoCalculo(conf) {
    if (conf.calculoEstoque === 'ESTOQUE_REAL') return null;
    if (conf.calculoEstoque === 'ESTOQUE_CUSTOMIZADO') {
        if (!String(conf.formulaEstoque || '').trim()) throw new ErroEstoque('A fórmula de estoque customizada da integração está vazia: informe a fórmula ou escolha outro cálculo de estoque', { configuracao: true });
        return String(conf.formulaEstoque);
    }
    return 'funEstoqueAtual';
}

/** Setores de estoque da integração (códigos). Sem nenhum: erro de configuração. */
async function setoresDa(conf, informados = null) {
    const setores = (informados || (await require('./configuracao').setoresEstoque(conf.id))).map((s) => Number(s.setor || s)).filter((n) => n > 0);
    if (!setores.length) throw new ErroEstoque('A integração não tem setor de estoque: escolha os setores em "Estoque e preço" na tela da integração', { configuracao: true });
    return setores;
}

/** Saldo de um produto nos setores (sem truncar). opcoes.estoqueReal para testes. */
async function saldoDoProduto(conf, produto, setores, { estoqueReal = null } = {}) {
    const calcular = estoqueReal || require('../../compras/setor').getEstoqueReal;
    const formula = formulaDoCalculo(conf);
    let total = 0;
    for (const s of setores) total += Number(await calcular(Number(produto), Number(s), conf.empresaId, 'S', formula)) || 0;
    return r4(total);
}

/** Saldo do kit: menor parte inteira de saldo ÷ quantidade, pelo item que limita. */
async function saldoDoKit(conf, kit, setores, opcoes = {}) {
    const itens = opcoes.itens || await consultar(`SELECT PROD_SERV AS produto, SUM(QUANTIDADE) AS quantidade FROM ${B('publico')}.ite_padr WHERE PADRONIZADO = :p AND PROD_SERV > 0 GROUP BY PROD_SERV`, { p: Number(kit) });
    if (!itens.length) throw new ErroEstoque(`o kit ${kit} não tem produtos no cadastro de serviços padronizados`);
    let menor = null;
    for (const i of itens) {
        const s = Math.trunc(r4((await saldoDoProduto(conf, i.produto, setores, opcoes)) / (Number(i.quantidade) || 1)));
        if (menor === null || s < menor) menor = s;
    }
    return menor;
}

/** Quantidade a enviar de um anúncio (puro, dado o saldo). */
function quantidade(a, saldo) {
    return Math.max(0, a.fixo ? Math.trunc(a.valorFixo) : Math.trunc(r4(saldo - Math.max(0, a.margem))));
}

/** Quantidade de um produto ou kit (lê o saldo só quando o anúncio não é de saldo fixo). */
async function quantidadeDe(conf, a, setores, { kit = false, ...opcoes } = {}) {
    if (a.fixo) return quantidade(a, 0);
    return quantidade(a, kit ? await saldoDoKit(conf, a.codigo, setores, opcoes) : await saldoDoProduto(conf, a.codigo, setores, opcoes));
}

/**
 * Envia o estoque de produtos (ou kits, com opcoes.kit). Devolve Map(código → { ok, nada?, mensagem, quantidade }). Erro de
 * configuração e de acesso à loja valem para todos (sobem). opcoes de teste: { ligados, setores, estoqueReal, itens }.
 */
async function enviar(conf, http, codigos, opcoes = {}) {
    const resultado = new Map();
    const kit = !!opcoes.kit;
    const ligados = opcoes.ligados || await anuncios.ler(conf.empresaId, kit ? 'padronizado' : 'produto', codigos);
    let setores = null;
    for (const codigo of [...new Set(codigos.map(Number))]) {
        const a = ligados.get(codigo);
        if (!a || !a.integrar) { resultado.set(codigo, { ok: true, nada: true, mensagem: `${kit ? 'kit' : 'produto'} desmarcado para a Tray nesta empresa: nada a enviar` }); continue; }
        if (!a.alvos.length) { resultado.set(codigo, { ok: true, nada: true, mensagem: `${kit ? 'kit' : 'produto'} ainda sem código na loja: o estoque vai com o cadastro` }); continue; }
        let q;
        if (a.fixo) q = quantidade(a, 0);
        else {
            formulaDoCalculo(conf);
            setores = setores || await setoresDa(conf, opcoes.setores);
            try { q = await quantidadeDe(conf, a, setores, { ...opcoes, kit }); } catch (erro) {
                if (erro.configuracao) throw erro;
                resultado.set(codigo, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
                continue;
            }
        }
        const falhas = await anuncios.alterarTodos(http, a.alvos, { stock: q }, 'o estoque');
        if (falhas.length) resultado.set(codigo, { ok: false, quantidade: q, mensagem: `Não enviado: ${falhas.join('; ')}${falhas.length < a.alvos.length ? ` (o estoque ${q} foi aos demais códigos)` : ''}` });
        else resultado.set(codigo, { ok: true, quantidade: q, mensagem: `estoque ${q}${a.fixo ? ' (saldo fixo)' : ''} enviado (código ${a.codigos.join(', ')} da loja)` });
    }
    return resultado;
}

module.exports = { enviar, setoresDa, saldoDoProduto, saldoDoKit, quantidade, quantidadeDe, formulaDoCalculo, ErroEstoque };
