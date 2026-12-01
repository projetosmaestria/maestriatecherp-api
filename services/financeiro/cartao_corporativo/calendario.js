/*
 * Calendário das faturas do cartão corporativo (sem banco).
 *
 * Fatura = competência AAAA-MM do mês do VENCIMENTO. O fechamento é no dia DIA_FECHAMENTO: no mesmo mês do vencimento
 * quando o dia de vencimento é maior que o de fechamento (fecha 3, vence 10), senão no mês anterior (fecha 25, vence 5).
 * A fatura junta as compras do dia seguinte ao fechamento anterior até o dia do fechamento (inclusive). Dia que não existe
 * no mês (31 em fevereiro) vira o último dia do mês.
 *
 * Compra parcelada: a parcela 1 cai na fatura da data da compra e cada parcela seguinte na fatura do mês seguinte.
 */

const p2 = (n) => String(n).padStart(2, '0');
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate();
const iso = (ano, mes, dia) => `${ano}-${p2(mes)}-${p2(Math.min(dia, ultimoDia(ano, mes)))}`;

/** Soma meses a um par ano/mês (mês de 1 a 12). */
function somarMes(ano, mes, n) {
	const total = ano * 12 + (mes - 1) + Number(n || 0);
	return { ano: Math.floor(total / 12), mes: (total % 12) + 1 };
}

function partes(competencia) {
	const m = /^(\d{4})-(\d{2})$/.exec(String(competencia || ''));
	if (!m) return null;
	const ano = Number(m[1]);
	const mes = Number(m[2]);
	return mes >= 1 && mes <= 12 ? { ano, mes } : null;
}

const competenciaDe = ({ ano, mes }) => `${ano}-${p2(mes)}`;

function somarDias(data, dias) {
	const d = new Date(`${data}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	return d.toISOString().slice(0, 10);
}

/** O vencimento cai no mesmo mês do fechamento? */
const venceNoMesDoFechamento = (cartao) => Number(cartao.dia_vencimento) > Number(cartao.dia_fechamento);

/** Datas da fatura de uma competência: { competencia, inicio, fechamento, vencimento }. */
function datasDaFatura(cartao, competencia) {
	const c = partes(competencia);
	if (!c) throw new Error(`Competência inválida: ${competencia}`);
	const fech = venceNoMesDoFechamento(cartao) ? c : somarMes(c.ano, c.mes, -1);
	const fechAnterior = somarMes(fech.ano, fech.mes, -1);
	return {
		competencia: competenciaDe(c),
		inicio: somarDias(iso(fechAnterior.ano, fechAnterior.mes, Number(cartao.dia_fechamento)), 1),
		fechamento: iso(fech.ano, fech.mes, Number(cartao.dia_fechamento)),
		vencimento: iso(c.ano, c.mes, Number(cartao.dia_vencimento)),
	};
}

/** Competência (AAAA-MM) da fatura em que cai uma compra feita na data. */
function competenciaDaData(cartao, data) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(data || '').slice(0, 10));
	if (!m) throw new Error(`Data inválida: ${data}`);
	const ano = Number(m[1]);
	const mes = Number(m[2]);
	const dia = Number(m[3]);
	const diaFech = Math.min(Number(cartao.dia_fechamento), ultimoDia(ano, mes));
	const fech = dia <= diaFech ? { ano, mes } : somarMes(ano, mes, 1);
	return competenciaDe(venceNoMesDoFechamento(cartao) ? fech : somarMes(fech.ano, fech.mes, 1));
}

/** Competência n meses depois. */
function competenciaSeguinte(competencia, n = 1) {
	const c = partes(competencia);
	return competenciaDe(somarMes(c.ano, c.mes, n));
}

/** Divide o total em partes iguais (2 casas); a última fecha a diferença, como o desktop. */
function dividir(total, quantidade) {
	const q = Math.max(1, parseInt(quantidade, 10) || 1);
	const parte = r2(total / q);
	const lista = [];
	let soma = 0;
	for (let i = 1; i <= q; i++) {
		const v = i < q ? parte : r2(total - soma);
		lista.push(v);
		soma = r2(soma + v);
	}
	return lista;
}

/** Parcelas da compra: [{ parcela, parcelas, valor, competencia, vencimento, fechamento }]. */
function parcelasDaCompra(cartao, { data, valor, parcelas = 1 }) {
	const q = Math.max(1, parseInt(parcelas, 10) || 1);
	const primeira = competenciaDaData(cartao, data);
	return dividir(r2(valor), q).map((v, i) => {
		const comp = competenciaSeguinte(primeira, i);
		const d = datasDaFatura(cartao, comp);
		return { parcela: i + 1, parcelas: q, valor: v, competencia: comp, vencimento: d.vencimento, fechamento: d.fechamento };
	});
}

/** MM/AAAA (COMPETENCIA do ct_pagar) de uma data AAAA-MM-DD ou de uma competência AAAA-MM. */
const competenciaTitulo = (v) => `${String(v).slice(5, 7)}/${String(v).slice(0, 4)}`;

module.exports = { datasDaFatura, competenciaDaData, competenciaSeguinte, parcelasDaCompra, dividir, competenciaTitulo, somarDias, ultimoDia, r2 };
