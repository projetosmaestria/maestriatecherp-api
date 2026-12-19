const b = require('./banco');
const consulta = require('./consulta');

/*
 * Previsão de viagem no faturamento do pedido (chamado 51693, etapa 2, decisão 9 de 18/12/2026). Como o desktop
 * (TOrcamentoUtils.validarFaturamentoPrevisaoViagem em _Shared/uOrcamentoUtils.pas, chamado pelo FaturDireto e pela NF):
 *   - pela placa da nota acha o tipo do veículo (cad_veic.TIPO_VEICULO_ID) e conta as notas do pedido já emitidas com
 *     veículos desse tipo; quando a contagem chega às viagens previstas do tipo (parte inteira da soma), faturar de novo
 *     pede a 031.11 e a confirmação do usuário (fica no histórico do pedido); sem a permissão, não fatura;
 *   - FOB com o frete zerado pede confirmação (FaturDireto: "Não foi informado o valor do frete...");
 *   - "Outro" lembra, depois de faturar, de conferir o faturamento do CT-e (mensagemPrevisaoViagemFaturada).
 * Diferenças do desktop: notas canceladas não contam, entram também as notas de vários pedidos (pedidos_nf), a placa é
 * comparada sem hífen e espaços, e um veículo de um tipo que não está na previsão também pede a confirmação (o desktop
 * deixava passar a primeira nota desse tipo).
 * Sem o parâmetro "Previsão de viagens" ou sem previsão gravada no pedido, nada muda.
 */

// Mesma função usada pelo desktop para liberar o faturamento acima das viagens (no catálogo ela se chama
// "Usar Forma de Pgto. Personalizada": o desktop reaproveitou o item)
const PERMISSAO_ACIMA = {
	codigo: '031.11', nome: 'Usar Forma de Pgto. Personalizada',
	caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 031 - Saídas',
};

const placaLimpa = (v) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const SQL_PLACA = (col) => `REPLACE(REPLACE(UPPER(TRIM(${col})), '-', ''), ' ', '')`;

/** Veículo da placa: { placa, codigo, tipo, tipo_descricao } ou null. */
async function veiculo(placa, t = null) {
	const p = placaLimpa(placa);
	if (!p) return null;
	const [v] = await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.PLACA) AS placa, COALESCE(v.TIPO_VEICULO_ID, 0) AS tipo, TRIM(tv.DESCRICAO) AS descricao
		FROM ${b.PUB()}.cad_veic v LEFT JOIN ${b.PUB()}.cad_tipoveiculo tv ON tv.ID = v.TIPO_VEICULO_ID
		WHERE ${SQL_PLACA('v.PLACA')} = :p ORDER BY (v.TIPO_VEICULO_ID > 0) DESC, v.CODIGO LIMIT 1`, { p }, t).catch(() => []);
	return v ? { codigo: Number(v.codigo), placa: v.placa || p, tipo: Number(v.tipo) || 0, tipo_descricao: v.descricao || '' } : { codigo: 0, placa: p, tipo: 0, tipo_descricao: '' };
}

/** Notas (não canceladas) do pedido por tipo de veículo da placa: Map tipo → quantidade. */
async function notasPorTipo(pedido, t = null) {
	const linhas = await b.consultar(`SELECT cv.tipo, COUNT(DISTINCT nf.CODIGO) AS notas
		FROM ${b.PRI()}.cad_nf nf
		JOIN (SELECT DISTINCT ${SQL_PLACA('PLACA')} AS placa, TIPO_VEICULO_ID AS tipo FROM ${b.PUB()}.cad_veic WHERE TIPO_VEICULO_ID > 0) cv
			ON cv.placa = ${SQL_PLACA('nf.PLACA_VEICULO')}
		WHERE (nf.PEDIDO = :pedido OR nf.CODIGO IN (SELECT NF FROM ${b.PRI()}.pedidos_nf WHERE PEDIDO = :pedido AND COMP_VEND = 'V'))
			AND nf.CLI_FOR = 'C' AND COALESCE(nf.CANCELADA, 'N') <> 'S' AND COALESCE(nf.PLACA_VEICULO, '') <> ''
		GROUP BY cv.tipo`, { pedido: Number(pedido) || 0 }, t);
	return new Map(linhas.map((l) => [Number(l.tipo), Number(l.notas) || 0]));
}

/**
 * Situação das viagens do pedido para a nota com a placa informada, ou null (parâmetro desligado ou pedido sem previsão).
 * { pedido, modalidade, com_cte, km, valor_total, viagens: [{ tipo, descricao, previstas, faturadas, valor_viagem }], veiculo, previstas,
 *   faturadas, acima, sem_tipo }
 */
async function situacao(pedido, placa, t = null) {
	if (!(await consulta.ativa(t))) return null;
	const prev = await consulta.ler(pedido, t);
	if (!prev) return null;
	const [porTipo, v] = await Promise.all([notasPorTipo(pedido, t), veiculo(placa, t)]);
	const viagens = prev.viagens.map((x) => ({ tipo: x.tipo, descricao: x.descricao, previstas: Math.trunc(x.quantidade), faturadas: porTipo.get(x.tipo) || 0, valor_viagem: x.valor_viagem }));
	const doTipo = v && v.tipo ? viagens.find((x) => x.tipo === v.tipo) : null;
	const previstas = doTipo ? doTipo.previstas : 0;
	const faturadas = v && v.tipo ? porTipo.get(v.tipo) || 0 : 0;
	return {
		pedido: Number(pedido), modalidade: prev.modalidade, com_cte: prev.com_cte, km: prev.km, valor_total: prev.valor_total,
		viagens, veiculo: v, previstas, faturadas,
		// Sem placa ou com um veículo sem tipo, o desktop não confere; a janela avisa
		sem_tipo: !v || !v.tipo,
		acima: !!(v && v.tipo && prev.viagens.length && faturadas >= previstas),
	};
}

/** Mensagens da conferência (as mesmas do desktop, com o pedido e o tipo). */
function mensagens(s) {
	const tipo = s.veiculo && s.veiculo.tipo_descricao ? s.veiculo.tipo_descricao : `tipo ${s.veiculo ? s.veiculo.tipo : ''}`;
	const fora = !s.viagens.some((x) => s.veiculo && x.tipo === s.veiculo.tipo);
	const detalhe = fora
		? `o veículo ${s.veiculo.placa} é do tipo ${tipo}, que não está na previsão de viagem do pedido ${s.pedido}`
		: `o pedido ${s.pedido} previu ${s.previstas} viagem(ns) de ${tipo} e já tem ${s.faturadas} nota(s) com veículos desse tipo`;
	return {
		bloqueio: `Não é possível faturar acima da quantidade prevista para o tipo de veículo informado: ${detalhe}.`,
		pergunta: `Faturar acima da quantidade prevista para o tipo de veículo? ${detalhe.charAt(0).toUpperCase()}${detalhe.slice(1)}.`,
		historico: `faturado acima da quantidade prevista para o tipo de veículo ${tipo} (${s.faturadas + 1}ª nota, ${s.previstas} prevista(s))`,
	};
}

const AVISO_OUTRO = (pedido) => `Pedido ${pedido} com previsão de viagem do tipo Outro: verifique o faturamento do CT-e.`;
const PERGUNTA_FOB = (pedido) => `O pedido ${pedido} tem previsão de viagem com frete FOB e o valor do frete está zerado. Deseja continuar com o faturamento?`;

module.exports = { PERMISSAO_ACIMA, situacao, mensagens, veiculo, notasPorTipo, placaLimpa, AVISO_OUTRO, PERGUNTA_FOB };
