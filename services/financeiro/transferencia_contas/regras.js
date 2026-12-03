/*
 * Regras puras da transferência de valores entre contas movimento (TRANSFERENCIAS.pas, btnTransferirClick):
 * só conferem e normalizam o que a tela mandou, sem banco. A conferência no banco (conta liberada, plano
 * operacional, centro de custo) fica em ./index.js.
 */

const LIMITES = { historico: 250, valor: 99999999.99 };

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const codigo = (v) => (/^\d{1,10}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : 0);
const texto = (v) => String(v ?? '').replace(/\0/g, '').replace(/\r\n?/g, '\n').trim();

/** Data AAAA-MM-DD existente (aceita também DD/MM/AAAA); vazio quando inválida. */
function dataIso(v) {
	const s = String(v ?? '').trim();
	const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
	const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : s.slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso <= '1900-01-01') return '';
	const d = new Date(`${iso}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : '';
}

/** Valor em reais: número ou texto "1.234,56" / "1234.56". */
function valorEmReais(v) {
	if (typeof v === 'number') return r2(v);
	const s = String(v ?? '').trim().replace(/^R\$\s*/, '');
	if (!s) return 0;
	const normal = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
	return /^-?\d+(\.\d+)?$/.test(normal) ? r2(normal) : NaN;
}

/**
 * Confere o pedido da tela. Devolve { dados, problemas } — problemas é a lista de mensagens (422) na ordem dos
 * campos da tela, e dados vem normalizado: { origem, destino, valor, data, plano, centro, historico, conciliar }.
 */
function normalizar(body = {}) {
	const problemas = [];
	const dados = {
		origem: codigo(body.origem),
		destino: codigo(body.destino),
		valor: valorEmReais(body.valor),
		data: dataIso(body.data),
		plano: codigo(body.plano),
		centro: codigo(body.centro),
		historico: texto(body.historico),
		conciliar: body.conciliar === true || ['S', 's', '1', 'true'].includes(String(body.conciliar ?? '')),
	};
	if (!dados.origem) problemas.push('Informe a conta de origem.');
	if (!dados.destino) problemas.push('Informe a conta de destino.');
	if (dados.origem && dados.origem === dados.destino) problemas.push('A conta de destino deve ser diferente da conta de origem.');
	if (Number.isNaN(dados.valor) || !(dados.valor > 0)) problemas.push('Informe um valor maior que zero.');
	else if (dados.valor > LIMITES.valor) problemas.push(`O valor não pode passar de R$ ${LIMITES.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}.`);
	if (!dados.data) problemas.push('Informe uma data da transferência válida.');
	if (!dados.plano) problemas.push('Informe o plano financeiro.');
	if (body.centro !== undefined && body.centro !== null && String(body.centro).trim() !== '' && String(body.centro).trim() !== '0' && !dados.centro) {
		problemas.push('Centro de custo inválido.');
	}
	if (dados.historico.length > LIMITES.historico) problemas.push(`O histórico pode ter até ${LIMITES.historico} caracteres (tem ${dados.historico.length}).`);
	return { dados, problemas };
}

/**
 * Histórico gravado nos dois lançamentos. O desktop grava só o que foi digitado (em branco quando nada foi
 * digitado); aqui, sem histórico, cada lado diz de onde veio ou para onde foi o dinheiro.
 */
function historicos({ historico, origem, destino }) {
	if (historico) return { debito: historico, credito: historico };
	return {
		debito: `Transferência para a conta ${destino.codigo} - ${destino.nome}`.slice(0, LIMITES.historico),
		credito: `Transferência da conta ${origem.codigo} - ${origem.nome}`.slice(0, LIMITES.historico),
	};
}

module.exports = { LIMITES, normalizar, historicos, dataIso, valorEmReais, codigo };
