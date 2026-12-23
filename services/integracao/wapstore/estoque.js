const itens = require('./itens');

/*
 * Wapstore — estoque dos produtos (decisões 10 e 11): PUT /products/stock-batch { estoques: [{ sku | idProduto e
 * idAtributoSimples, estoque }] }, sempre com o saldo ATUAL.
 *
 * Quantidade: soma, pelos setores de estoque da integração, do cálculo escolhido (ESTOQUE_ATUAL, ESTOQUE_REAL ou
 * ESTOQUE_CUSTOMIZADO), menos a reserva do produto na empresa (quantidade fixa ou percentual do saldo). Negativo vira 0 e a
 * quantidade vai inteira (truncada), como o desktop. Sem setor configurado nada é enviado: enviar 0 zeraria a loja.
 *
 * O desktop segurava o segundo envio do mesmo produto por 5 minutos e a pendência ficava para trás; aqui o lote substitui a
 * trava. Kit não tem estoque próprio: a loja calcula pelos produtos da lista.
 */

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

/** Quantidade a enviar (puro): saldo menos a reserva, inteira e nunca negativa. */
function quantidade(saldo, reserva = {}) {
    const s = r4(saldo);
    const menos = reserva.tipo === 'RESERVA_PERCENTUAL' ? Math.trunc(r4((Math.max(0, s) * reserva.saldo) / 100)) : (reserva.tipo === 'RESERVA' ? reserva.saldo : 0);
    return Math.max(0, Math.trunc(r4(s - menos)));
}

/** Envia o estoque. Devolve Map(produto → { ok, nada?, definitivo?, mensagem, quantidade }). opcoes (testes): { lidos, setores, estoqueReal }. */
async function enviar(conf, http, produtos, opcoes = {}) {
    const resultado = new Map();
    const lista = [...new Set(produtos.map(Number))];
    const lidos = opcoes.lidos || await itens.ler(conf, 'produto', lista);
    formulaDoCalculo(conf);
    let setores = null;
    const linhas = [];
    for (const codigo of lista) {
        const a = lidos.get(codigo);
        if (!a || !a.integrar) { resultado.set(codigo, { ok: true, nada: true, mensagem: 'produto desmarcado para a Wapstore: nada a enviar' }); continue; }
        const id = itens.identificador(conf, a, conf.codigoEstoque);
        if (id.espera) { resultado.set(codigo, { ok: true, nada: true, mensagem: 'produto ainda sem código na loja: o estoque vai depois do cadastro' }); continue; }
        if (id.problema) { resultado.set(codigo, { ok: false, definitivo: true, mensagem: `Não enviado: ${id.problema}` }); continue; }
        setores = setores || await setoresDa(conf, opcoes.setores);
        let q;
        try { q = quantidade(await saldoDoProduto(conf, codigo, setores, opcoes), a.reserva); } catch (erro) {
            if (erro.configuracao) throw erro;
            resultado.set(codigo, { ok: false, mensagem: `Erro ao calcular o estoque: ${erro.message}` });
            continue;
        }
        linhas.push({ codigo, corpo: { ...id, estoque: q } });
    }
    const envio = linhas.length ? await itens.emLotes(http, 'products/stock-batch', 'estoques', linhas) : new Map();
    for (const l of linhas) {
        const motivo = envio.get(l.codigo);
        // Pelo SKU a loja pode já ter o produto; se não tem e o cadastro ainda não foi, o estoque vai depois dele
        if (motivo && !(lidos.get(l.codigo) || {}).wapstore) { resultado.set(l.codigo, { ok: true, nada: true, mensagem: 'produto ainda sem código na loja: o estoque vai depois do cadastro' }); continue; }
        const alvo = l.corpo.sku ? `SKU ${l.corpo.sku}` : `código ${l.corpo.idProduto}`;
        resultado.set(l.codigo, motivo ? { ok: false, quantidade: l.corpo.estoque, mensagem: `Não enviado: a loja recusou o estoque do ${alvo}: ${motivo}` }
            : { ok: true, quantidade: l.corpo.estoque, mensagem: `estoque ${l.corpo.estoque} enviado (${alvo})` });
    }
    return resultado;
}

module.exports = { enviar, setoresDa, saldoDoProduto, quantidade, formulaDoCalculo, ErroEstoque };
