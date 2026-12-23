/*
 * Conciliação marketplace — casamento das liberações com as vendas do SAX (função pura, sem banco).
 *
 * Decisões 3, 7 e 8 (00_decisoes.md):
 *   - pedido (ORDER_ID) ou carrinho (PACK_ID) × cad_orca.PEDIDO_PARCEIRO_PRECODE; sem os dois, EXTERNAL_REFERENCE
 *     (é o que o SAX desktop usa hoje);
 *   - confere a empresa: o pedido precisa ser da empresa dona da conta do marketplace ou de uma das empresas que
 *     faturam por ela (empresas; chamado 52438: relatório na conta da Matriz, nota da filial de SP);
 *   - confere o valor com a tolerância (empresa ou conta); acima dela fica DIVERGENTE para decidir na tela
 *     (baixa parcial, desconto ou ignorar);
 *   - baixa as parcelas do pedido em ordem (parcela, vencimento) até o valor liberado; uma liberação que cobre
 *     parcelas inteiras (venda parcelada liberada parcela a parcela) casa só com elas.
 *
 *   casar(movimentos, pedidos, { empresaId, empresas, tolerancia })   (empresas: [empresa da conta, outras]; sem ela, [empresaId])
 *     movimentos: [{ id, tipo, pedidoExterno, carrinhoExterno, referenciaExterna, valorBruto }]  (só os de tipo "venda"
 *                 entram; os demais voltam em "ignorados")
 *     pedidos:    [{ id, numero, numeros?, filial, situacao, fulfillment, titulos: [{ id, parcela, vencimento, valor, saldo, baixado, documento }] }]
 *     (o mesmo número em mais de um pedido: vale o único das empresas da conta que não está cancelado — situação CA)
 *   → { grupos: [...], ignorados: [ids] }
 *
 * Cada grupo: { numero, por: 'pedido'|'carrinho'|'referencia'|null, movimentos: [ids], pedidoId, pedidosIds,
 *   situacao, motivo, valor, valorAberto, diferenca, baixas: [{ tituloId, parcela, valor, desconto, acrescimo, parcial }] }
 */

const SITUACOES = {
    CASADO: 'Pronto para baixar',
    DIVERGENTE: 'Valor diferente do título',
    SEM_VENDA: 'Pedido não encontrado no MaestriaTech',
    SEM_NUMERO: 'Movimento sem número de pedido',
    SEM_TITULO: 'Pedido sem título a receber (sem nota ou não faturado)',
    FULL_SEM_TITULO: 'Venda do Full sem título a receber',
    BAIXADO: 'Títulos do pedido já baixados',
    OUTRA_EMPRESA: 'Pedido de outra empresa',
    AMBIGUO: 'Mais de um pedido do MaestriaTech com o mesmo número',
    SEM_VALOR: 'Sem valor a baixar (devolução no mesmo período)',
};

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => String(v ?? '').trim();
const moeda = (v) => r2(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function indexar(pedidos) {
    const mapa = new Map();
    for (const p of pedidos || []) {
        // "numeros": todos os números com que o pedido foi achado (PEDIDO_PARCEIRO_PRECODE e o saleChannelOrderId da Plug4Market)
        for (const n of new Set([num(p.numero), ...(p.numeros || []).map(num)].filter(Boolean))) {
            if (!mapa.has(n)) mapa.set(n, []);
            mapa.get(n).push(p);
        }
    }
    return mapa;
}

/** Acha o(s) pedido(s) do movimento: pelo pedido, pelo carrinho e por fim pela referência externa. */
function localizar(m, indice) {
    const tentativas = [['pedido', num(m.pedidoExterno)], ['carrinho', num(m.carrinhoExterno)], ['referencia', num(m.referenciaExterna)]];
    for (const [por, numero] of tentativas) {
        if (numero && indice.has(numero)) return { por, numero, pedidos: indice.get(numero) };
    }
    const numero = tentativas.find(([, n]) => n);
    return { por: null, numero: numero ? numero[1] : '', pedidos: [] };
}

const ordemTitulos = (a, b) => (Number(a.parcela) || 0) - (Number(b.parcela) || 0)
    || String(a.vencimento || '').localeCompare(String(b.vencimento || '')) || (Number(a.id) || 0) - (Number(b.id) || 0);

/** Distribui o valor nas parcelas em aberto, em ordem, e classifica. */
function distribuir(valor, titulos, tolerancia) {
    const abertos = titulos.filter((t) => !t.baixado && r2(t.saldo ?? t.valor) > 0).sort(ordemTitulos);
    const valorAberto = r2(abertos.reduce((s, t) => s + r2(t.saldo ?? t.valor), 0));
    const baixas = [];
    let restante = r2(valor);
    for (const t of abertos) {
        if (restante <= 0) break;
        const saldo = r2(t.saldo ?? t.valor);
        const alocar = r2(Math.min(saldo, restante));
        baixas.push({ tituloId: t.id, parcela: Number(t.parcela) || 0, saldo, valor: alocar, desconto: 0, acrescimo: 0, parcial: alocar < saldo });
        restante = r2(restante - alocar);
    }
    const ultima = baixas[baixas.length - 1];
    const falta = ultima ? r2(ultima.saldo - ultima.valor) : 0;

    if (restante > 0) {
        // Liberado mais do que o aberto
        if (restante <= tolerancia && ultima) {
            ultima.acrescimo = restante;
            return { situacao: 'CASADO', valorAberto, diferenca: restante, baixas, motivo: `Liberado R$ ${moeda(restante)} a mais que o aberto (dentro da tolerância).` };
        }
        return { situacao: 'DIVERGENTE', valorAberto, diferenca: restante, baixas, motivo: `Liberado R$ ${moeda(restante)} a mais que o total em aberto do pedido (R$ ${moeda(valorAberto)}).` };
    }
    if (ultima && ultima.parcial) {
        if (falta <= tolerancia) {
            ultima.desconto = falta;
            ultima.valor = r2(ultima.valor);
            ultima.parcial = false;
            return { situacao: 'CASADO', valorAberto, diferenca: r2(-falta), baixas, motivo: falta > 0 ? `Faltou R$ ${moeda(falta)} na parcela ${ultima.parcela} (dentro da tolerância, vira desconto).` : '' };
        }
        return { situacao: 'DIVERGENTE', valorAberto, diferenca: r2(-falta), baixas, motivo: `O valor liberado não fecha a parcela ${ultima.parcela}: faltam R$ ${moeda(falta)} (baixa parcial, desconto ou ignorar).` };
    }
    return { situacao: 'CASADO', valorAberto, diferenca: 0, baixas, motivo: '' };
}

/** Empresas aceitas pela conta: a lista informada ou só a empresa da conta. */
function empresasAceitas(empresaId, empresas) {
    const lista = (Array.isArray(empresas) && empresas.length ? empresas : [empresaId]).map(Number).filter((n) => n > 0);
    return new Set(lista);
}

/** Texto das empresas da conta para as mensagens ("1" ou "1, 5"). */
const textoEmpresas = (aceitas) => [...aceitas].join(', ');

function casar(movimentos, pedidos, { empresaId, empresas, tolerancia = 0 } = {}) {
    const tol = Math.max(0, r2(tolerancia));
    const aceitas = empresasAceitas(empresaId, empresas);
    const indice = indexar(pedidos);
    const ignorados = [];
    const grupos = new Map();

    for (const m of movimentos || []) {
        if (m.tipo && m.tipo !== 'venda') { ignorados.push(m.id); continue; }
        const achado = localizar(m, indice);
        if (achado.pedidos.length > 1) {
            // Número repetido (ex.: pedido refeito ou de outra filial): fica o único das empresas da conta não cancelado
            const daEmpresa = achado.pedidos.filter((p) => aceitas.has(Number(p.filial)) && String(p.situacao || '').toUpperCase() !== 'CA');
            if (daEmpresa.length === 1) achado.pedidos = daEmpresa;
        }
        let chave;
        if (achado.pedidos.length === 1) chave = `p:${achado.pedidos[0].id}`;
        else if (achado.pedidos.length > 1) chave = `a:${achado.numero}`;
        else chave = achado.numero ? `n:${achado.numero}` : `s:${m.id}`;
        if (!grupos.has(chave)) {
            grupos.set(chave, {
                numero: achado.numero, por: achado.por, movimentos: [], pedidoId: achado.pedidos.length === 1 ? achado.pedidos[0].id : null,
                pedidosIds: achado.pedidos.map((p) => p.id), _pedidos: achado.pedidos, valor: 0,
            });
        }
        const g = grupos.get(chave);
        g.movimentos.push(m.id);
        g.valor = r2(g.valor + (Number(m.valorBruto) || 0));
    }

    const saida = [];
    for (const g of grupos.values()) {
        const pedidosDoGrupo = g._pedidos;
        delete g._pedidos;
        const base = { ...g, valorAberto: 0, diferenca: 0, baixas: [] };
        if (!g.numero) saida.push({ ...base, situacao: 'SEM_NUMERO', motivo: SITUACOES.SEM_NUMERO });
        else if (!pedidosDoGrupo.length) saida.push({ ...base, situacao: 'SEM_VENDA', motivo: `Nenhum pedido do MaestriaTech com o número ${g.numero} (vincule manualmente).` });
        else if (pedidosDoGrupo.length > 1) saida.push({ ...base, situacao: 'AMBIGUO', motivo: `${pedidosDoGrupo.length} pedidos do MaestriaTech com o número ${g.numero}: escolha na tela.` });
        else {
            const p = pedidosDoGrupo[0];
            const titulos = p.titulos || [];
            if (!aceitas.has(Number(p.filial))) {
                saida.push({
                    ...base, situacao: 'OUTRA_EMPRESA',
                    motivo: `O pedido ${p.id} é da empresa ${p.filial}, que não fatura por esta conta (empresas da conta: ${textoEmpresas(aceitas)}). Se as notas desta conta também saem pela empresa ${p.filial}, inclua-a em "Empresas que faturam por esta conta" no cadastro da conta.`,
                });
            }
            else if (g.valor <= 0) saida.push({ ...base, situacao: 'SEM_VALOR', motivo: SITUACOES.SEM_VALOR });
            else if (!titulos.length && p.fulfillment) saida.push({ ...base, situacao: 'FULL_SEM_TITULO', motivo: `O pedido ${p.id} é do Full e não tem título a receber (no MaestriaTech as vendas do Full não geram conta a receber): defina na tela como lançar.` });
            else if (!titulos.length) saida.push({ ...base, situacao: 'SEM_TITULO', motivo: `O pedido ${p.id} não tem título a receber (sem nota fiscal ou não faturado).` });
            else if (titulos.every((t) => t.baixado || r2(t.saldo ?? t.valor) <= 0)) saida.push({ ...base, situacao: 'BAIXADO', motivo: `Os títulos do pedido ${p.id} já estão baixados.` });
            else saida.push({ ...base, ...distribuir(g.valor, titulos, tol) });
        }
    }
    return { grupos: saida, ignorados };
}

module.exports = { casar, distribuir, ordemTitulos, empresasAceitas, SITUACOES };
