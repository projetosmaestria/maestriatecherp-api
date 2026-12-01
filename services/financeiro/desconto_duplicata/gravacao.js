const b = require('../baixa/banco');
const calc = require('./calculo');
const consulta = require('./consulta');
const { ErroDesconto, T, texto, n, SEM_DATA } = require('./comum');

/*
 * Novo, alterar e excluir o desconto (SpeedButton3Click de CadDescDuplicatas.pas e btnExcluirClick de DescDuplicatas.pas).
 * O desconto aberto guarda os títulos (sai_duplic com o juros de cada um) e marca cada título como descontado
 * (ct_receb.DATA_DESCONTO = data do desconto e CONTA_DESCONTO = conta); nada entra na conta até a efetivação.
 *
 * Regras (as do desktop): data do desconto, conta que não seja caixa (e liberada ao usuário), histórico, valor em
 * dinheiro maior que zero (duplicatas − juros − IOF − contrato − documento), plano financeiro de cada valor informado,
 * fornecedor quando há juros, IOF, contrato ou documento (os pagamentos são gerados em nome dele). Desconto efetuado não
 * é alterado. Diferenças (correções): o juros do desconto é sempre a soma dos juros dos títulos (o desktop deixava digitar
 * um total e redistribuía); o centro de custo das duplicatas é gravado (o desktop mostrava e não gravava); os títulos são
 * conferidos de novo na gravação (em aberto, sem outro desconto, vencimento depois da data do desconto) e os códigos de
 * conta, planos, centros, fornecedor e empresa são validados (422 com a lista).
 */

const r2 = calc.r2;
const ENCARGOS = [['valor_iof', 'plano_iof', 'IOF'], ['valor_contrato', 'plano_contrato', 'contrato'], ['valor_documento', 'plano_documento', 'documento']];

/** Lê o que veio da tela; devolve dados e problemas que não dependem do banco. */
function lerDados(corpo = {}) {
	const titulos = (Array.isArray(corpo.titulos) ? corpo.titulos : []).map((x) => ({ codigo: n(x.codigo), valor_juros: r2(x.valor_juros) }))
		.filter((x) => x.codigo > 0);
	const d = {
		data_cadastro: b.dataValida(corpo.data_cadastro) || b.agora().data,
		data_desconto: b.dataValida(corpo.data_desconto),
		conta: n(corpo.conta), filial: n(corpo.filial), fornecedor: n(corpo.fornecedor), historico: String(corpo.historico ?? '').trim(),
		valor_iof: r2(corpo.valor_iof), valor_contrato: r2(corpo.valor_contrato), valor_documento: r2(corpo.valor_documento),
		plano_dinheiro: n(corpo.plano_dinheiro), plano_juros: n(corpo.plano_juros), plano_iof: n(corpo.plano_iof),
		plano_contrato: n(corpo.plano_contrato), plano_documento: n(corpo.plano_documento),
		centro: n(corpo.centro), centro_juros: n(corpo.centro_juros), centro_iof: n(corpo.centro_iof), titulos,
	};
	const erros = [];
	if (!d.data_desconto) erros.push('Informe a data do desconto.');
	if (!d.conta) erros.push('Informe a conta.');
	if (!d.filial) erros.push('Escolha a empresa.');
	if (!d.historico) erros.push('Informe o histórico.');
	else if (d.historico.length > 255) erros.push('O histórico pode ter até 255 caracteres.');
	if (!titulos.length) erros.push('Escolha ao menos um título para o desconto.');
	if (new Set(titulos.map((x) => x.codigo)).size !== titulos.length) erros.push('Há título repetido na lista.');
	if (titulos.some((x) => x.valor_juros < 0)) erros.push('O juros de um título não pode ser negativo.');
	for (const [campo, , rotulo] of ENCARGOS) if (d[campo] < 0) erros.push(`O valor de ${rotulo} não pode ser negativo.`);
	return { d, erros };
}

/** Confere tudo no banco (títulos, conta, planos...). Devolve os dados com os títulos lidos e os totais, ou lança 422. */
async function validar(corpo, { codigo = 0, contaLiberada = async () => true, filialLiberada = async () => true, t = null } = {}) {
	const { d, erros } = lerDados(corpo);
	const existe = async (sql, c) => {
		if (!(n(c) > 0)) return null;
		const [r] = await b.consultar(sql, { c: n(c) }, t).catch(() => [null]);
		return r || null;
	};
	let titulos = [];
	if (d.titulos.length && d.data_desconto) {
		const lidos = await b.consultar(`SELECT R.CODIGO AS codigo, TRIM(R.DOCUMENTO) AS documento, R.VALOR AS valor, DATE_FORMAT(R.VENCIMENTO, '%Y-%m-%d') AS vencimento,
				R.FILIAL AS filial, IFNULL(R.VALOR_PAGO, 0) AS valor_pago, IFNULL(R.AGRUP_DESTINO, 0) AS agrup_destino, DATE_FORMAT(R.DATA_DESCONTO, '%Y-%m-%d') AS data_desconto,
				(SELECT X.COD_DESC FROM ${T.titulos()} X WHERE X.COD_DUPLIC = R.CODIGO AND ${SEM_DATA('X.DATA_CANCEL')} AND X.COD_DESC <> :codigo LIMIT 1) AS outro_desconto,
				(SELECT COUNT(*) FROM ${T.titulos()} X WHERE X.COD_DUPLIC = R.CODIGO AND X.COD_DESC = :codigo) AS deste
			FROM ${b.FIN()}.ct_receb R WHERE R.CODIGO IN (:lista) ${t ? 'FOR UPDATE' : ''}`, { lista: d.titulos.map((x) => x.codigo), codigo: n(codigo) }, t);
		const porCodigo = new Map(lidos.map((x) => [n(x.codigo), x]));
		for (const x of d.titulos) {
			const r = porCodigo.get(x.codigo);
			if (!r) { erros.push(`O título ${x.codigo} não foi encontrado.`); continue; }
			const ident = `O título ${r.codigo}${texto(r.documento) ? ` (doc. ${texto(r.documento)})` : ''}`;
			if (!(await filialLiberada(r.filial))) { erros.push(`${ident} não foi encontrado.`); continue; }
			const deste = n(r.deste) > 0;
			if (r2(r.valor_pago) > 0) erros.push(`${ident} já está baixado.`);
			else if (n(r.agrup_destino) > 0) erros.push(`${ident} foi agrupado ou desmembrado.`);
			else if (n(r.outro_desconto) > 0) erros.push(`${ident} já está no desconto ${r.outro_desconto}.`);
			else if (!deste && b.dataValida(r.data_desconto)) erros.push(`${ident} já está descontado.`);
			else if (!deste && !(calc.dias(r.vencimento, d.data_desconto) > 0)) erros.push(`${ident} vence antes ou no dia do desconto (${b.dataBr(r.vencimento)}).`);
			if (x.valor_juros > r2(r.valor)) erros.push(`O juros do título ${r.codigo} (${b.moeda(x.valor_juros)}) passa do valor dele (${b.moeda(r.valor)}).`);
			titulos.push({ codigo: n(r.codigo), documento: texto(r.documento), valor: r2(r.valor), vencimento: r.vencimento, valor_juros: x.valor_juros });
		}
	}
	const tot = calc.totais(titulos, { iof: d.valor_iof, contrato: d.valor_contrato, documento: d.valor_documento }, d.data_desconto);
	if (titulos.length && !(tot.dinheiro > 0)) erros.push(`O valor em dinheiro precisa ser maior que zero (duplicatas ${b.moeda(tot.duplicatas)} − juros e encargos ${b.moeda(tot.encargos)}).`);
	if (!d.plano_dinheiro) erros.push('Informe o plano financeiro do dinheiro (duplicatas).');
	if (tot.juros > 0 && !d.plano_juros) erros.push('Informe o plano financeiro dos juros.');
	for (const [campo, plano, rotulo] of ENCARGOS) if (d[campo] > 0 && !d[plano]) erros.push(`Informe o plano financeiro do ${rotulo}.`);
	if (tot.encargos > 0 && !d.fornecedor) erros.push('Informe o fornecedor (o banco): os pagamentos dos juros e encargos são gerados em nome dele.');
	if (d.conta) {
		const c = await existe(`SELECT CODIGO AS codigo, TIPO_CONTA AS tipo, FILIAL AS filial, TRIM(NOME) AS nome FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :c`, d.conta);
		if (!c) erros.push(`A conta ${d.conta} não existe.`);
		else if (String(c.tipo).toUpperCase() === 'C') erros.push('Você não pode usar uma conta do tipo caixa para desconto de duplicatas.');
		else if (!(await contaLiberada(c))) erros.push(`A conta ${d.conta} não está liberada para você (Colaboradores > Contas do colaborador).`);
	}
	if (d.filial && !(await existe(`SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, d.filial))) erros.push(`A empresa ${d.filial} não existe.`);
	else if (d.filial && !(await filialLiberada(d.filial))) erros.push(`A empresa ${d.filial} não está liberada para você.`);
	if (d.fornecedor && !(await existe(`SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, d.fornecedor))) erros.push(`O fornecedor ${d.fornecedor} não existe.`);
	for (const [plano, rotulo] of [['plano_dinheiro', 'do dinheiro'], ['plano_juros', 'dos juros'], ['plano_iof', 'do IOF'], ['plano_contrato', 'do contrato'], ['plano_documento', 'do documento']]) {
		if (d[plano] && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c AND TIPO = 'O' AND IFNULL(ATIVO, 'S') = 'S'`, d[plano]))) {
			erros.push(`O plano financeiro ${rotulo} (${d[plano]}) não existe, está inativo ou não é de lançamento (operacional).`);
		}
	}
	for (const [centro, rotulo] of [['centro', 'das duplicatas'], ['centro_juros', 'dos juros'], ['centro_iof', 'do IOF']]) {
		if (d[centro] && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, d[centro]))) erros.push(`O centro de custo ${rotulo} (${d[centro]}) não existe.`);
	}
	// Sem o valor, o plano/centro do encargo não vale (como o desktop, que limpava o campo)
	if (!(tot.juros > 0)) Object.assign(d, { plano_juros: 0, centro_juros: 0 });
	if (!(d.valor_iof > 0)) Object.assign(d, { plano_iof: 0, centro_iof: 0 });
	if (!(d.valor_contrato > 0)) d.plano_contrato = 0;
	if (!(d.valor_documento > 0)) d.plano_documento = 0;
	if (!(tot.encargos > 0)) d.fornecedor = 0;
	const unicos = [...new Set(erros)];
	if (unicos.length) throw new ErroDesconto(422, unicos.join(' '), { erros: unicos });
	return { ...d, titulos, totais: tot };
}

const VALORES = (d) => ({
	desc: d.data_desconto, dinh: d.totais.dinheiro, iof: d.valor_iof, doc: d.valor_documento, contr: d.valor_contrato, cont: d.conta,
	centr: d.plano_dinheiro, cjur: d.plano_juros, ciof: d.plano_iof, cdoc: d.plano_documento, ccontr: d.plano_contrato, fil: d.filial, forn: d.fornecedor,
	hist: d.historico, cenj: d.centro_juros, ceni: d.centro_iof, cc: d.centro || null,
});

async function gravarTitulos(t, codigo, d) {
	for (const x of d.titulos) {
		await b.inserir(`INSERT INTO ${T.titulos()} (COD_DESC, COD_DUPLIC, VALOR_JUROS, MOVIMENTO, DATA_CANCEL) VALUES (:desc, :dupl, :juros, 0, '0000-00-00')`,
			{ desc: codigo, dupl: x.codigo, juros: x.valor_juros }, t);
		await b.executar(`UPDATE ${b.FIN()}.ct_receb SET DATA_DESCONTO = :data, CONTA_DESCONTO = :conta WHERE CODIGO = :c`, { data: d.data_desconto, conta: d.conta, c: x.codigo }, t);
	}
}

/** Títulos ativos (sem cancelamento) do desconto deixam de estar descontados e saem do desconto. */
async function soltarTitulos(t, codigo) {
	await b.executar(`UPDATE ${b.FIN()}.ct_receb SET DATA_DESCONTO = '0000-00-00', CONTA_DESCONTO = 0
		WHERE CODIGO IN (SELECT COD_DUPLIC FROM ${T.titulos()} WHERE COD_DESC = :codigo AND ${SEM_DATA('DATA_CANCEL')})`, { codigo }, t);
	await b.executar(`DELETE FROM ${T.titulos()} WHERE COD_DESC = :codigo`, { codigo }, t);
}

/** Novo desconto. Devolve o detalhe. */
async function incluir(corpo, opcoes = {}) {
	return b.emTransacao(null, async (t) => {
		const d = await validar(corpo, { ...opcoes, t });
		const codigo = await b.inserir(`INSERT INTO ${T.desconto()} (DATA_CADASTRO, DATA_DESCONTO, DATA_EFETIVACAO, VALOR_DINHEIRO, VALOR_IOF, VALOR_DOCUMENTO,
				VALOR_CONTRATO, CONTA, CONTA_ENTRADA, CONTA_JUROS, CONTA_IOF, CONTA_DOCUMENTO, CONTA_CONTRATO, PGTO_JUROS, PGTO_IOF, PGTO_CONTRATO, PGTO_DOCUMENTO,
				FILIAL, FORNECEDOR, HISTORICO, SITUACAO, CENTRO_JUROS, CENTRO_IOF, LIG_ID_CENTROCUSTO)
			VALUES (:cad, :desc, '0000-00-00', :dinh, :iof, :doc, :contr, :cont, :centr, :cjur, :ciof, :cdoc, :ccontr, 0, 0, 0, 0, :fil, :forn,
				CONVERT(:hist USING latin1), 'A', :cenj, :ceni, :cc)`, { ...VALORES(d), cad: d.data_cadastro }, t);
		await gravarTitulos(t, codigo, d);
		return { codigo, log: `DESCONTO DE DUPLICATAS - Cód.: ${codigo}; Data do desc.: ${b.dataBr(d.data_desconto)}` };
	});
}

/** Altera o desconto aberto (os títulos são regravados). */
async function alterar(codigo, corpo, opcoes = {}) {
	return b.emTransacao(null, async (t) => {
		const [atual] = await b.consultar(`SELECT SITUACAO AS situacao FROM ${T.desconto()} WHERE CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
		if (!atual) throw new ErroDesconto(404, `Desconto de duplicatas ${codigo} não encontrado.`);
		if (atual.situacao === 'D') throw new ErroDesconto(409, 'Não é possível alterar um desconto efetuado. Estorne o desconto antes.');
		const d = await validar(corpo, { ...opcoes, codigo: n(codigo), t });
		await b.executar(`UPDATE ${T.desconto()} SET DATA_DESCONTO = :desc, VALOR_DINHEIRO = :dinh, VALOR_IOF = :iof, VALOR_DOCUMENTO = :doc, VALOR_CONTRATO = :contr,
				CONTA = :cont, CONTA_ENTRADA = :centr, CONTA_JUROS = :cjur, CONTA_IOF = :ciof, CONTA_DOCUMENTO = :cdoc, CONTA_CONTRATO = :ccontr, PGTO_JUROS = 0,
				PGTO_IOF = 0, PGTO_CONTRATO = 0, PGTO_DOCUMENTO = 0, FILIAL = :fil, FORNECEDOR = :forn, HISTORICO = CONVERT(:hist USING latin1), CENTRO_JUROS = :cenj,
				CENTRO_IOF = :ceni, LIG_ID_CENTROCUSTO = :cc
			WHERE CODIGO = :codigo`, { ...VALORES(d), codigo: n(codigo) }, t);
		await soltarTitulos(t, n(codigo));
		await gravarTitulos(t, n(codigo), d);
		return { codigo: n(codigo), log: `DESCONTO DE DUPLICATAS - Cód.: ${codigo}; Data do desc.: ${b.dataBr(d.data_desconto)}` };
	});
}

/** Exclui um desconto aberto (o efetuado é estornado antes por quem chama). */
async function excluirAberto(t, codigo) {
	const [d] = await b.consultar(`SELECT SITUACAO AS situacao, FORNECEDOR AS fornecedor, VALOR_DINHEIRO AS dinheiro, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') AS cadastro
		FROM ${T.desconto()} WHERE CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
	if (!d) throw new ErroDesconto(404, `Desconto de duplicatas ${codigo} não encontrado.`);
	if (d.situacao === 'D') throw new ErroDesconto(409, `O desconto ${codigo} está efetuado: estorne antes de excluir.`);
	await soltarTitulos(t, n(codigo));
	await b.executar(`DELETE FROM ${T.desconto()} WHERE CODIGO = :codigo`, { codigo: n(codigo) }, t);
	return `DESCONTO DE DUPLICATAS - Cód.: ${codigo}; Fornecedor: ${d.fornecedor}; Valor em dinheiro: ${b.moeda(d.dinheiro)}; Data de cadastro: ${b.dataBr(d.cadastro)}`;
}

module.exports = { lerDados, validar, incluir, alterar, excluirAberto, soltarTitulos, consulta };
