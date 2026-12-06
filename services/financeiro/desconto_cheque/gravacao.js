const b = require('../baixa/banco');
const caixa = require('../caixa_balcao');
const regrasCheque = require('../cheque_recebido/regras');
const chequesConsulta = require('../cheque_recebido/consulta');
const calc = require('./calculo');
const consulta = require('./consulta');

/*
 * Novo, alterar e excluir o desconto de cheques (CadDescCheques.pas e o Excluir de DescCheques.pas), cada operação
 * numa transação. Como no desktop, os cheques passam a "Descontado" (T) ao gravar o desconto (conta e data do desconto
 * no cheque) e nada entra na conta até efetuar (efetivacao.js). Diferenças de propósito (correções do desktop):
 *   - o código do desconto vem do INSERT (o desktop relia "o último com a mesma data, conta e situação");
 *   - FORNECEDOR e CLIENTE sem valor ficam NULL (o desktop gravava 0 ao alterar, o que viola a chave estrangeira);
 *   - o juros do desconto (VALOR_JUROS) é sempre a soma dos juros dos cheques, também ao alterar (o desktop não atualizava);
 *   - a situação de cada cheque é conferida de novo ao gravar, por leitura atual (FOR UPDATE): em carteira, fora de
 *     outro desconto e de depósito, visível ao usuário e da empresa do desconto quando o cheque tem empresa; a marcação
 *     só muda cheque ainda livre e, se algum não estiver mais, nada fica gravado (409);
 *   - com "Permitir desconto de cheque com data retroativa" = Não, o vencimento é comparado com a data do desconto (o
 *     desktop comparava com o dia de hoje);
 *   - conta ativa, liberada ao usuário e que não seja caixa; planos operacionais e ativos; centro, fornecedor, cliente e
 *     empresa conferidos (422 com a lista de problemas).
 */

const n = (v) => Number(v) || 0;
const r2 = calc.r2;
const erro = regrasCheque.erro;
const SEM_DATA = consulta.SEM_DATA;
const ENCARGOS = [['valor_iof', 'plano_iof', 'IOF'], ['valor_tarifas', 'plano_tarifas', 'outras tarifas']];

async function exigirDesconto(t, codigo, acesso) {
	const d = await consulta.ler(codigo, acesso, { t, travar: true });
	if (!d) throw erro(404, `Desconto de cheques ${codigo} não encontrado.`);
	return d;
}

/** Parâmetro do sistema "Permitir desconto de cheque com data retroativa" (S/N). */
async function permiteRetroativo(t) {
	const [p] = await b.consultar(`SELECT DESCONTAR_CHEQUE_RETROATIVO AS v FROM ${b.PRI()}.parametros LIMIT 1`, {}, t).catch(() => []);
	return String((p && p.v) || 'S').toUpperCase() !== 'N';
}

/** Lê o corpo da requisição (sem banco). */
function lerDados(corpo = {}) {
	const cheques = (Array.isArray(corpo.cheques) ? corpo.cheques : [])
		.map((x) => (typeof x === 'object' && x ? { codigo: n(x.codigo), valor_juros: r2(x.valor_juros) } : { codigo: n(x), valor_juros: 0 }))
		.filter((x) => x.codigo > 0);
	const entradas = (Array.isArray(corpo.entradas) ? corpo.entradas : []).map((e) => ({
		banco: regrasCheque.normalizarBanco(e && e.banco), agencia: String((e && e.agencia) ?? '').trim(), conta: String((e && e.conta) ?? '').trim(),
		numero: String((e && e.numero) ?? '').trim(), valor: r2(e && e.valor), vencimento: b.dataValida(e && e.vencimento), emitente: String((e && e.emitente) ?? '').trim(),
	}));
	return {
		data_desconto: b.dataValida(corpo.data_desconto), filial: n(corpo.filial), conta: n(corpo.conta), fornecedor: n(corpo.fornecedor), cliente: n(corpo.cliente),
		plano_dinheiro: n(corpo.plano_dinheiro), plano_juros: n(corpo.plano_juros), plano_iof: n(corpo.plano_iof), plano_tarifas: n(corpo.plano_tarifas),
		centro: n(corpo.centro), historico: String(corpo.historico ?? '').trim(), valor_iof: r2(corpo.valor_iof), valor_tarifas: r2(corpo.valor_tarifas),
		cheques, entradas,
	};
}

/**
 * Confere o cabeçalho, os cheques e os cheques de entrada (todos os problemas de uma vez: 422 com a lista) e devolve os
 * valores normalizados com os totais. `desconto`: código do desconto em alteração (os cheques dele continuam valendo).
 */
async function conferir(t, corpo, acesso, { desconto = 0 } = {}) {
	const d = lerDados(corpo);
	const erros = [];
	const conflitos = []; // cheque que já não está livre (em outro desconto, em depósito, fora da carteira): 409
	const existe = async (sql, c) => (n(c) > 0 ? (await b.consultar(sql, { c: n(c) }, t))[0] || null : null);
	if (!d.data_desconto) erros.push('Informe a data do desconto.');
	if (!d.historico) erros.push('Informe o histórico.');
	else if (d.historico.length > 255) erros.push('O histórico pode ter até 255 caracteres.');
	if (d.valor_iof < 0) erros.push('O valor do IOF não pode ser negativo.');
	if (d.valor_tarifas < 0) erros.push('O valor das outras tarifas não pode ser negativo.');
	if (new Set(d.cheques.map((x) => x.codigo)).size !== d.cheques.length) erros.push('Há cheque repetido na lista.');

	const [empresa] = d.filial ? await b.consultar(`SELECT FILIAL AS filial FROM ${b.PRI()}.empresas WHERE FILIAL = :f AND IFNULL(ATIVO, 'S') = 'S'`, { f: d.filial }, t) : [];
	if (!empresa) erros.push('Informe a empresa do desconto.');
	else if (Array.isArray(acesso.filiais) && !acesso.filiais.map(Number).includes(n(empresa.filial))) erros.push('A empresa do desconto não está liberada para você.');

	const conta = d.conta > 0 ? await chequesConsulta.conta(d.conta, acesso, { caixa: false, t }) : null;
	if (!conta) erros.push('Informe a conta do desconto (ativa, que não seja caixa e liberada para você em Colaboradores > Contas do colaborador).');

	// Cheques: em carteira, fora de outro desconto ativo e de depósito, visíveis e da empresa do desconto (ou já neste desconto)
	const cheques = [];
	if (!d.cheques.length) erros.push('Escolha ao menos um cheque para o desconto.');
	else {
		const codigos = d.cheques.map((x) => x.codigo);
		// Leituras atuais: os cheques com FOR UPDATE (trava e situação/valor de agora) e os vínculos com LOCK IN SHARE MODE;
		// dois descontos gravados ao mesmo tempo com o mesmo cheque: o segundo espera a trava e lê o cheque já descontado
		// Ordem das travas igual à do efetuar e do cancelamento: sai_desc antes de cheques
		const ativos = await b.consultar(`SELECT COD_CHEQUE AS cheque, COD_DESC AS desconto FROM ${b.FIN()}.sai_desc
			WHERE COD_CHEQUE IN (:codigos) AND ${SEM_DATA('DATA_CANCEL')} LOCK IN SHARE MODE`, { codigos }, t);
		const atuais = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NUM_CHEQUE) AS numero, SITUACAO AS situacao, VALOR AS valor, FILIAL_DEPOSITO AS filial,
				DATE_FORMAT(IF(VENCIMENTO > '1900-01-01', VENCIMENTO, NULL), '%Y-%m-%d') AS vencimento
			FROM ${b.FIN()}.cheques WHERE CODIGO IN (:codigos) ORDER BY CODIGO FOR UPDATE`, { codigos }, t);
		const depositos = await b.consultar(`SELECT CHEQUE AS cheque, DEPOSITO AS deposito FROM ${b.FIN()}.depos_cheques WHERE CHEQUE IN (:codigos) LOCK IN SHARE MODE`,
			{ codigos }, t);
		const visiveis = await b.consultar(`SELECT ch.CODIGO AS codigo FROM ${b.FIN()}.cheques ch WHERE ch.CODIGO IN (:codigos) AND ${chequesConsulta.empresasVisiveis(acesso)}`,
			{ codigos }, t);
		const retroativo = await permiteRetroativo(t);
		const porCodigo = new Map(atuais.map((l) => [n(l.codigo), l]));
		const visivel = new Set(visiveis.map((l) => n(l.codigo)));
		for (const x of d.cheques) {
			const c = porCodigo.get(x.codigo);
			if (!c || !visivel.has(x.codigo)) { erros.push(`Cheque ${x.codigo}: não encontrado.`); continue; }
			const outro = ativos.find((a) => n(a.cheque) === x.codigo && n(a.desconto) !== n(desconto));
			const neste = ativos.some((a) => n(a.cheque) === x.codigo && n(a.desconto) === n(desconto) && n(desconto) > 0);
			const deposito = depositos.find((a) => n(a.cheque) === x.codigo);
			const ident = `Cheque nº ${c.numero}`;
			if (outro) { conflitos.push(`${ident}: já está no desconto ${n(outro.desconto)}.`); continue; }
			if (deposito) { conflitos.push(`${ident}: está no depósito ${n(deposito.deposito)}.`); continue; }
			if (neste ? c.situacao !== 'T' : c.situacao !== 'C') {
				conflitos.push(`${ident}: está "${regrasCheque.SITUACOES[c.situacao] || c.situacao}"; só cheques em carteira entram no desconto.`);
				continue;
			}
			if (empresa && n(c.filial) > 0 && n(c.filial) !== n(empresa.filial)) erros.push(`${ident}: é da empresa ${n(c.filial)}, e o desconto é da empresa ${n(empresa.filial)}.`);
			if (!retroativo && d.data_desconto && c.vencimento && c.vencimento <= d.data_desconto) {
				erros.push(`${ident}: vence em ${b.dataBr(c.vencimento)}, até a data do desconto (o parâmetro "Permitir desconto de cheque com data retroativa" está desligado).`);
			}
			if (x.valor_juros < 0) erros.push(`${ident}: os juros não podem ser negativos.`);
			else if (x.valor_juros > r2(c.valor)) erros.push(`${ident}: os juros (${b.moeda(x.valor_juros)}) passam do valor do cheque (${b.moeda(c.valor)}).`);
			cheques.push({ codigo: x.codigo, numero: c.numero, valor: r2(c.valor), vencimento: c.vencimento, valor_juros: x.valor_juros, neste });
		}
	}

	// Cheques de entrada (o banco ou a factoring paga parte em cheques de terceiros)
	d.entradas.forEach((e, i) => {
		const faltam = [];
		if (!e.banco) faltam.push('banco');
		if (!e.agencia) faltam.push('agência');
		if (!e.conta) faltam.push('conta');
		if (!e.numero) faltam.push('número');
		if (!(e.valor > 0)) faltam.push('valor');
		if (!e.vencimento) faltam.push('vencimento');
		if (!e.emitente) faltam.push('emitente');
		if (faltam.length) erros.push(`Cheque de entrada ${i + 1}: informe ${faltam.join(', ')}.`);
		if (e.agencia.length > 10 || e.conta.length > 20 || e.numero.length > 10 || e.emitente.length > 50) erros.push(`Cheque de entrada ${i + 1}: agência (10), conta (20), número (10) ou emitente (50) com mais caracteres que o permitido.`);
	});

	const tot = calc.totais(cheques, { iof: d.valor_iof, tarifas: d.valor_tarifas, entrada: d.entradas.reduce((s, e) => s + e.valor, 0) }, d.data_desconto);
	if (cheques.length && !(tot.liquido > 0)) erros.push(`O valor líquido precisa ser maior que zero (cheques ${b.moeda(tot.cheques)} − juros e tarifas ${b.moeda(tot.encargos)}).`);
	else if (cheques.length && tot.dinheiro < 0) erros.push(`Os cheques de entrada (${b.moeda(tot.entrada)}) passam do valor líquido do desconto (${b.moeda(tot.liquido)}).`);

	if (!d.plano_dinheiro) erros.push('Informe o plano financeiro do dinheiro (crédito dos cheques na conta).');
	if (tot.juros > 0 && !d.plano_juros) erros.push('Informe o plano financeiro dos juros.');
	for (const [campo, plano, rotulo] of ENCARGOS) if (d[campo] > 0 && !d[plano]) erros.push(`Informe o plano financeiro do ${rotulo === 'IOF' ? 'IOF' : 'das outras tarifas'}.`);
	if (tot.encargos > 0 && !d.fornecedor) erros.push('Informe o fornecedor (o banco ou a factoring): os pagamentos dos juros e das tarifas são gerados em nome dele.');
	if (d.entradas.length && !d.cliente) erros.push('Informe o cliente dos cheques de entrada.');
	for (const [plano, rotulo] of [['plano_dinheiro', 'do dinheiro'], ['plano_juros', 'dos juros'], ['plano_iof', 'do IOF'], ['plano_tarifas', 'das outras tarifas']]) {
		if (!d[plano]) continue;
		try { await caixa.planoValido(t, d[plano]); } catch (e) { erros.push(`O plano financeiro ${rotulo} (${d[plano]}) não existe, está inativo ou não é operacional.`); }
	}
	if (d.centro && !(await existe(`SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, d.centro))) erros.push(`O centro de custo ${d.centro} não existe.`);
	if (d.fornecedor && !(await existe(`SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :c`, d.fornecedor))) erros.push(`O fornecedor ${d.fornecedor} não existe.`);
	if (d.entradas.length && d.cliente && !(await existe(`SELECT CODIGO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, d.cliente))) erros.push(`O cliente ${d.cliente} não existe.`);

	if (conflitos.length) {
		const lista = [...new Set([...conflitos, ...erros])];
		throw erro(409, lista.length === 1 ? lista[0] : `${conflitos.length === 1 ? 'Um cheque escolhido não está' : `${conflitos.length} cheques escolhidos não estão`} mais livres para o desconto: atualize a lista.`, lista);
	}
	const unicos = [...new Set(erros)];
	if (unicos.length) throw erro(422, unicos.length === 1 ? unicos[0] : 'Confira os dados do desconto.', unicos);
	// Sem o valor, o plano do encargo e o fornecedor não valem (como o desktop, que desabilitava os campos)
	if (!(tot.juros > 0)) d.plano_juros = 0;
	if (!(d.valor_iof > 0)) d.plano_iof = 0;
	if (!(d.valor_tarifas > 0)) d.plano_tarifas = 0;
	if (!(tot.encargos > 0)) d.fornecedor = 0;
	if (!d.entradas.length) d.cliente = 0;
	return { ...d, filial: n(empresa.filial), conta, cheques, totais: tot };
}

const VALORES = (v) => ({
	data: v.data_desconto, dinheiro: v.totais.dinheiro, juros: v.totais.juros, iof: v.valor_iof, tarifas: v.valor_tarifas, cliente: v.cliente || null,
	conta: v.conta.codigo, plano: v.plano_dinheiro, pjuros: v.plano_juros, piof: v.plano_iof, ptarifas: v.plano_tarifas, filial: v.filial,
	fornecedor: v.fornecedor || null, historico: v.historico, centro: v.centro || null,
});

/**
 * Coloca os cheques no desconto: Descontado (T), com a conta e a data do desconto, e a linha em sai_desc com o juros.
 * Só muda cheque ainda livre; se algum não estiver mais, nada fica gravado (409).
 */
async function marcarCheques(t, desconto, v, cheques) {
	if (!cheques.length) return;
	const codigos = cheques.map((c) => c.codigo);
	const marcados = await b.executar(`UPDATE ${b.FIN()}.cheques ch SET ch.SITUACAO = 'T', ch.DATA_BAIXA = :data, ch.CONTA_DESCONTO = :conta, ch.CHAVE_MVTO = 0
		WHERE ch.CODIGO IN (:codigos) AND ch.SITUACAO = 'C'
		AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.sai_desc X WHERE X.COD_CHEQUE = ch.CODIGO AND ${SEM_DATA('X.DATA_CANCEL')})
		AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.depos_cheques X WHERE X.CHEQUE = ch.CODIGO)`,
	{ data: v.data_desconto, conta: v.conta.codigo, codigos }, t);
	if (marcados !== codigos.length) {
		throw erro(409, `${codigos.length - marcados === 1 ? 'Um dos cheques escolhidos' : `${codigos.length - marcados} dos cheques escolhidos`} não está mais em carteira ou já entrou em outro desconto ou depósito: atualize a lista e grave de novo.`);
	}
	for (const c of cheques) {
		await b.inserir(`INSERT INTO ${b.FIN()}.sai_desc (COD_DESC, COD_CHEQUE, VALOR_JUROS, DATA_CANCEL) VALUES (:d, :c, :j, '0000-00-00')`,
			{ d: desconto, c: c.codigo, j: c.valor_juros }, t);
	}
}

/** Tira os cheques do desconto: voltam para a carteira, sem conta, data e lançamento do desconto. */
async function soltarCheques(t, desconto, codigos) {
	if (!codigos.length) return;
	await b.executar(`DELETE FROM ${b.FIN()}.sai_desc WHERE COD_DESC = :d AND COD_CHEQUE IN (:codigos)`, { d: desconto, codigos }, t);
	await b.executar(`UPDATE ${b.FIN()}.cheques SET SITUACAO = 'C', CONTA_DESCONTO = 0, DATA_BAIXA = '0000-00-00', CHAVE_MVTO = 0 WHERE CODIGO IN (:codigos) AND SITUACAO = 'T'`,
		{ codigos }, t);
}

/** Regrava os cheques de entrada (só no desconto aberto, quando ainda não viraram cheques). */
async function gravarEntradas(t, desconto, entradas) {
	await b.executar(`DELETE FROM ${b.FIN()}.ent_desc WHERE COD_DESC = :d`, { d: desconto }, t);
	for (const [i, e] of entradas.entries()) {
		await b.inserir(`INSERT INTO ${b.FIN()}.ent_desc (COD_DESC, COD_CHEQUE, SEQ, BANCO, AGENCIA, CONTA, NUM_CHEQUE, VALOR, VENCIMENTO, EMITENTE)
			VALUES (:d, 0, :seq, :banco, :agencia, :conta, :numero, :valor, :vencimento, CONVERT(:emitente USING latin1))`, {
			d: desconto, seq: i + 1, banco: e.banco, agencia: e.agencia, conta: e.conta, numero: e.numero, valor: e.valor, vencimento: e.vencimento, emitente: e.emitente,
		}, t);
	}
}

/** Novo desconto (aberto). Devolve { codigo, efeitos }. Efetuar na mesma transação fica com quem chama (index.js). */
async function incluir(t, corpo, acesso) {
	const v = await conferir(t, corpo, acesso);
	const codigo = await b.inserir(`INSERT INTO ${b.FIN()}.desc_cheques (DATA_CADASTRO, DATA_DESCONTO, DATA_EFETIVACAO, VALOR_DINHEIRO, VALOR_JUROS, VALOR_IOF, VALOR_TARIFAS,
			CLIENTE, CONTA, CONTA_ENTRADA, CONTA_JUROS, CONTA_IOF, CONTA_TARIFAS, MOVIMENTO, PGTO_JUROS, PGTO_IOF, PGTO_TARIFAS, FILIAL, FORNECEDOR, HISTORICO,
			SITUACAO, LIG_ID_CENTROCUSTO)
		VALUES (:cadastro, :data, '0000-00-00', :dinheiro, :juros, :iof, :tarifas, :cliente, :conta, :plano, :pjuros, :piof, :ptarifas, 0, 0, 0, 0, :filial, :fornecedor,
			CONVERT(:historico USING latin1), 'A', :centro)`, { ...VALORES(v), cadastro: b.agora().data }, t);
	await marcarCheques(t, codigo, v, v.cheques);
	await gravarEntradas(t, codigo, v.entradas);
	return { codigo, efeitos: { cheques_incluidos: v.cheques.map((c) => c.codigo), cheques_retirados: [] } };
}

/** Altera o desconto aberto: dados, cheques (retirados voltam à carteira) e cheques de entrada. Devolve { antes, codigo, efeitos }. */
async function alterar(t, codigo, corpo, acesso) {
	const d = await exigirDesconto(t, codigo, acesso);
	if (!d.acoes.alterar.pode) throw erro(409, d.acoes.alterar.motivo);
	const v = await conferir(t, corpo, acesso, { desconto: d.codigo });
	const antes = new Set(d.cheques_lista.filter((c) => !c.cancelado).map((c) => c.codigo));
	const agora = new Set(v.cheques.map((c) => c.codigo));
	const retirados = [...antes].filter((c) => !agora.has(c));
	await soltarCheques(t, d.codigo, retirados);
	await marcarCheques(t, d.codigo, v, v.cheques.filter((c) => !antes.has(c.codigo)));
	// Os que continuam acompanham a conta, a data e o juros novos
	for (const c of v.cheques.filter((x) => antes.has(x.codigo))) {
		await b.executar(`UPDATE ${b.FIN()}.sai_desc SET VALOR_JUROS = :j WHERE COD_DESC = :d AND COD_CHEQUE = :c`, { j: c.valor_juros, d: d.codigo, c: c.codigo }, t);
	}
	const mantidos = v.cheques.filter((x) => antes.has(x.codigo)).map((c) => c.codigo);
	if (mantidos.length) {
		await b.executar(`UPDATE ${b.FIN()}.cheques SET CONTA_DESCONTO = :conta, DATA_BAIXA = :data WHERE CODIGO IN (:codigos) AND SITUACAO = 'T'`,
			{ conta: v.conta.codigo, data: v.data_desconto, codigos: mantidos }, t);
	}
	await gravarEntradas(t, d.codigo, v.entradas);
	const ok = await b.executar(`UPDATE ${b.FIN()}.desc_cheques SET DATA_DESCONTO = :data, VALOR_DINHEIRO = :dinheiro, VALOR_JUROS = :juros, VALOR_IOF = :iof,
			VALOR_TARIFAS = :tarifas, CLIENTE = :cliente, CONTA = :conta, CONTA_ENTRADA = :plano, CONTA_JUROS = :pjuros, CONTA_IOF = :piof, CONTA_TARIFAS = :ptarifas,
			FILIAL = :filial, FORNECEDOR = :fornecedor, HISTORICO = CONVERT(:historico USING latin1), LIG_ID_CENTROCUSTO = :centro
		WHERE CODIGO = :codigo AND SITUACAO = 'A'`, { ...VALORES(v), codigo: d.codigo }, t);
	if (ok !== 1) throw erro(409, 'O desconto mudou enquanto era alterado. Atualize a tela e tente de novo.');
	return { antes: d, codigo: d.codigo, efeitos: { cheques_incluidos: [...agora].filter((c) => !antes.has(c)), cheques_retirados: retirados } };
}

/** Excluir (tudo ou nada; só abertos): os cheques voltam para a carteira. Devolve os descontos excluídos. */
async function excluir(t, codigos, acesso) {
	// Em ordem crescente: duas exclusões ao mesmo tempo travam os descontos na mesma ordem (sem deadlock)
	const lista = [...new Set(codigos.map(n).filter((x) => x > 0))].sort((x, y) => x - y);
	if (!lista.length) throw erro(422, 'Escolha ao menos um desconto.');
	const descontos = [];
	const recusados = [];
	const naoEncontrados = [];
	for (const codigo of lista) {
		const d = await consulta.ler(codigo, acesso, { t, travar: true });
		if (!d) naoEncontrados.push(codigo);
		else if (!d.acoes.excluir.pode) recusados.push(`Desconto ${d.codigo}: ${d.acoes.excluir.motivo}`);
		else descontos.push(d);
	}
	// Inexistente ou de empresa não liberada ao usuário: 404 (nada é excluído)
	if (naoEncontrados.length) throw erro(404, `Desconto de cheques ${naoEncontrados.join(', ')} não encontrado: nenhum foi excluído.`);
	if (recusados.length) {
		throw erro(409, lista.length === 1 ? recusados[0].replace(/^Desconto [^:]+: /, '')
			: `${recusados.length} desconto(s) não podem ser excluídos, então nenhum foi excluído: ${recusados.join(' ')}`, recusados);
	}
	for (const d of descontos) {
		await soltarCheques(t, d.codigo, d.cheques_lista.map((c) => c.codigo));
		await b.executar(`DELETE FROM ${b.FIN()}.sai_desc WHERE COD_DESC = :d`, { d: d.codigo }, t);
		await b.executar(`DELETE FROM ${b.FIN()}.ent_desc WHERE COD_DESC = :d`, { d: d.codigo }, t);
		const ok = await b.executar(`DELETE FROM ${b.FIN()}.desc_cheques WHERE CODIGO = :d AND SITUACAO = 'A'`, { d: d.codigo }, t);
		if (ok !== 1) throw erro(409, `O desconto ${d.codigo} mudou enquanto era excluído: nenhum foi excluído. Atualize a tela.`);
	}
	return descontos;
}

module.exports = { lerDados, conferir, incluir, alterar, excluir, exigirDesconto, permiteRetroativo, soltarCheques };
