const b = require('../baixa/banco');
const c = require('./comum');

/*
 * Cadastro do cartão corporativo e dos portadores (titular e adicionais). Regras:
 *   - aprovação por alçada (APROVACAO_ALCADA): T = a cada título (padrão: compras, encargos, tarifas e a fatura entram
 *     na aprovação), F = pela fatura (só o título da fatura fechada; services/financeiro/alcada/motor.js foraPeloCartao);
 *   - o cartão é de uma empresa só (FILIAL) e o emissor (banco/administradora) é um fornecedor;
 *   - dias de fechamento e de vencimento de 1 a 31 (dia que não existe no mês vira o último); limite ≥ 0;
 *   - o tipo de pagamento ligado (tip_rece) é único entre os cartões: títulos com ele entram como compras do cartão;
 *   - portador: um por colaborador no cartão, um titular só, final com 4 dígitos, limite próprio opcional;
 *   - os dias de fechamento/vencimento valem para as faturas criadas depois (as já criadas mantêm as datas);
 *   - cartão com compras ou faturas não é excluído (409): o caminho é inativar. Portador com compras não sai (409).
 */

const ROTULOS = {
	descricao: 'Descrição', filial: 'Empresa', emissor: 'Emissor', final: 'Final do cartão', bandeira: 'Bandeira', limite: 'Limite',
	dia_fechamento: 'Dia de fechamento', dia_vencimento: 'Dia de vencimento', conta: 'Conta de pagamento', tipo_pagamento: 'Tipo de pagamento ligado',
	plano_compras: 'Plano das compras', centro_custo: 'Centro de custo', plano_juros: 'Plano dos juros', plano_iof: 'Plano do IOF',
	plano_multa: 'Plano da multa', plano_tarifa: 'Plano das tarifas', comprovante_obrigatorio: 'Comprovante obrigatório',
	limite_acao: 'Compra acima do limite', aprovacao_alcada: 'Aprovação por alçada', data_inicio: 'Início do controle', ativo: 'Ativo', observacao: 'Observação', portadores: 'Portadores',
};

const PLANOS = ['plano_compras', 'plano_juros', 'plano_iof', 'plano_multa', 'plano_tarifa'];
const sn = (v, padrao = 'N') => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' ? 'S' : v === false || v === 'N' || v === 'n' || v === 0 || v === '0' ? 'N' : padrao);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => parseInt(v, 10) || 0;

/** Normaliza o corpo do cadastro (sem banco). */
function normalizar(corpo = {}) {
	const d = {
		filial: inteiro(corpo.filial), descricao: texto(corpo.descricao), emissor: inteiro(corpo.emissor), final: texto(corpo.final).replace(/\D/g, ''),
		bandeira: texto(corpo.bandeira), limite: c.r2(String(corpo.limite ?? '0').replace(',', '.')), dia_fechamento: inteiro(corpo.dia_fechamento),
		dia_vencimento: inteiro(corpo.dia_vencimento), conta: inteiro(corpo.conta), tipo_pagamento: inteiro(corpo.tipo_pagamento),
		centro_custo: inteiro(corpo.centro_custo), comprovante_obrigatorio: sn(corpo.comprovante_obrigatorio), limite_acao: corpo.limite_acao === 'B' ? 'B' : 'A',
		aprovacao_alcada: corpo.aprovacao_alcada === 'F' ? 'F' : 'T',
		data_inicio: b.dataValida(corpo.data_inicio) || b.agora().data, ativo: sn(corpo.ativo, 'S'), observacao: texto(corpo.observacao),
	};
	PLANOS.forEach((p) => { d[p] = inteiro(corpo[p]); });
	d.portadores = (Array.isArray(corpo.portadores) ? corpo.portadores : []).map((p) => ({
		id: inteiro(p.id), colaborador: inteiro(p.colaborador), titular: sn(p.titular), final: texto(p.final).replace(/\D/g, ''),
		limite: c.r2(String(p.limite ?? '0').replace(',', '.')), ativo: sn(p.ativo, 'S'),
	}));
	return d;
}

/** Problemas do cadastro que não dependem do banco. */
function problemas(d) {
	const erros = [];
	if (!d.descricao) erros.push('Informe a descrição do cartão.');
	else if (d.descricao.length > 60) erros.push('A descrição pode ter até 60 caracteres.');
	if (!(d.filial > 0)) erros.push('Escolha a empresa do cartão.');
	if (!(d.emissor > 0)) erros.push('Escolha o emissor (banco ou administradora) do cartão.');
	if (d.final && d.final.length !== 4) erros.push('O final do cartão tem 4 dígitos.');
	if (d.bandeira.length > 30) erros.push('A bandeira pode ter até 30 caracteres.');
	if (!(d.limite >= 0)) erros.push('O limite não pode ser negativo.');
	if (!(d.dia_fechamento >= 1 && d.dia_fechamento <= 31)) erros.push('Informe o dia de fechamento (1 a 31).');
	if (!(d.dia_vencimento >= 1 && d.dia_vencimento <= 31)) erros.push('Informe o dia de vencimento (1 a 31).');
	if (d.observacao.length > 255) erros.push('A observação pode ter até 255 caracteres.');
	const colabs = d.portadores.map((p) => p.colaborador);
	d.portadores.forEach((p, i) => {
		const rot = `Portador ${i + 1}`;
		if (!(p.colaborador > 0)) erros.push(`${rot}: escolha o colaborador.`);
		if (p.final && p.final.length !== 4) erros.push(`${rot}: o final do cartão tem 4 dígitos.`);
		if (!(p.limite >= 0)) erros.push(`${rot}: o limite não pode ser negativo.`);
	});
	const repetidos = colabs.filter((x, i) => x > 0 && colabs.indexOf(x) !== i);
	if (repetidos.length) erros.push(`Colaborador repetido nos portadores: ${[...new Set(repetidos)].join(', ')}.`);
	if (d.portadores.filter((p) => p.titular === 'S').length > 1) erros.push('O cartão tem um titular só (os demais são adicionais).');
	return erros;
}

/** Problemas que dependem do banco (códigos que não existem, tipo de pagamento já ligado a outro cartão). */
async function problemasDoBanco(t, d, id = 0) {
	const erros = [];
	if (d.filial > 0 && !(await c.existe(t, `SELECT FILIAL FROM ${b.PRI()}.empresas WHERE FILIAL = :x`, { x: d.filial }))) erros.push(`A empresa ${d.filial} não existe.`);
	if (d.emissor > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PUB()}.cad_forn WHERE CODIGO = :x`, { x: d.emissor }))) erros.push(`O fornecedor (emissor) ${d.emissor} não existe.`);
	if (d.conta > 0) {
		const [ct] = await b.consultar(`SELECT CODIGO AS codigo, TIPO_CONTA AS tipo, FILIAL AS filial FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :x`, { x: d.conta }, t);
		if (!ct) erros.push(`A conta movimento ${d.conta} não existe.`);
		else if (ct.tipo === 'C') erros.push('A conta de pagamento precisa ser uma conta bancária (não um caixa).');
	}
	if (d.tipo_pagamento > 0) {
		if (!(await c.existe(t, `SELECT CODIGO FROM ${b.FIN()}.tip_rece WHERE CODIGO = :x`, { x: d.tipo_pagamento }))) erros.push(`O tipo de pagamento ${d.tipo_pagamento} não existe.`);
		const [outro] = await b.consultar(`SELECT ID AS id, TRIM(DESCRICAO) AS descricao FROM ${c.T.cartao()} WHERE TIPO_PAGAMENTO_ID = :x AND ID <> :id`, { x: d.tipo_pagamento, id }, t);
		if (outro) erros.push(`O tipo de pagamento ${d.tipo_pagamento} já está ligado ao cartão ${outro.id} - ${outro.descricao}.`);
	}
	for (const p of PLANOS) {
		if (d[p] > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :x AND TIPO = 'O'`, { x: d[p] }))) {
			erros.push(`${ROTULOS[p]}: o plano financeiro ${d[p]} não existe ou não é uma conta de lançamento.`);
		}
	}
	if (d.centro_custo > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PRI()}.centro_custo WHERE CODIGO = :x`, { x: d.centro_custo }))) erros.push(`O centro de custo ${d.centro_custo} não existe.`);
	for (const p of d.portadores) {
		if (p.colaborador > 0 && !(await c.existe(t, `SELECT CODIGO FROM ${b.PUB()}.cad_vend WHERE CODIGO = :x`, { x: p.colaborador }))) erros.push(`O colaborador ${p.colaborador} não existe.`);
	}
	const [dup] = await b.consultar(`SELECT ID AS id FROM ${c.T.cartao()} WHERE FILIAL = :f AND LOWER(TRIM(DESCRICAO)) = LOWER(:d) AND ID <> :id`, { f: d.filial, d: d.descricao, id }, t);
	if (dup) erros.push(`Já existe um cartão com a descrição "${d.descricao}" nesta empresa (código ${dup.id}).`);
	return erros;
}

const nulo = (v) => (n(v) > 0 ? n(v) : null);
const n = c.n;

function valoresBanco(d) {
	return {
		filial: d.filial, descricao: d.descricao, emissor: d.emissor, final: d.final, bandeira: d.bandeira, limite: d.limite,
		fech: d.dia_fechamento, venc: d.dia_vencimento, conta: nulo(d.conta), tipo: nulo(d.tipo_pagamento), plano_compras: nulo(d.plano_compras),
		centro: nulo(d.centro_custo), plano_juros: nulo(d.plano_juros), plano_iof: nulo(d.plano_iof), plano_multa: nulo(d.plano_multa),
		plano_tarifa: nulo(d.plano_tarifa), comprovante: d.comprovante_obrigatorio, acao: d.limite_acao, aprovacao: d.aprovacao_alcada, inicio: d.data_inicio, ativo: d.ativo,
		observacao: d.observacao,
	};
}

/** Cartão com os portadores, para a tela e o log. */
async function detalhe(t, id) {
	const cartao = await c.lerCartao(t, id);
	if (!cartao) return null;
	const portadores = await b.consultar(`SELECT p.ID AS id, p.COLABORADOR_ID AS colaborador, TRIM(COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO)) AS nome,
			p.TITULAR AS titular, TRIM(p.FINAL) AS final, p.LIMITE AS limite, p.ATIVO AS ativo,
			(SELECT COUNT(*) FROM ${c.T.compra()} x WHERE x.PORTADOR_ID = p.ID) AS compras
		FROM ${c.T.portador()} p LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = p.COLABORADOR_ID WHERE p.CARTAO_ID = :id ORDER BY p.TITULAR DESC, nome`, { id: n(id) }, t);
	const [nomes] = await b.consultar(`SELECT (SELECT COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) FROM ${b.PUB()}.cad_forn f WHERE f.CODIGO = :emissor) AS emissor_nome,
			(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${b.PRI()}.empresas e WHERE e.FILIAL = :filial) AS empresa_nome`, { emissor: n(cartao.emissor), filial: n(cartao.filial) }, t);
	return { ...cartao, ...(nomes || {}), portadores: portadores.map((p) => ({ ...p, limite: c.r2(p.limite), compras: n(p.compras) })) };
}

/** Texto dos portadores para o log ("Ana (titular, final 1234, limite 2.000,00); ..."). */
const textoPortadores = (lista) => (lista || []).map((p) => `${p.nome || `Colaborador ${p.colaborador}`} (${p.titular === 'S' ? 'titular' : 'adicional'}${p.final ? `, final ${p.final}` : ''}${n(p.limite) > 0 ? `, limite ${b.moeda(p.limite)}` : ''}${p.ativo === 'N' ? ', inativo' : ''})`).join('; ');

async function gravarPortadores(t, id, portadores) {
	const atuais = await b.consultar(`SELECT p.ID AS id, p.COLABORADOR_ID AS colaborador, (SELECT COUNT(*) FROM ${c.T.compra()} x WHERE x.PORTADOR_ID = p.ID) AS compras,
			(SELECT COUNT(*) FROM ${c.T.item()} i WHERE i.PORTADOR_ID = p.ID) AS itens
		FROM ${c.T.portador()} p WHERE p.CARTAO_ID = :id FOR UPDATE`, { id }, t);
	const mantidos = new Set(portadores.map((p) => p.colaborador));
	const sairao = atuais.filter((a) => !mantidos.has(n(a.colaborador)));
	const presos = sairao.filter((a) => n(a.compras) > 0 || n(a.itens) > 0);
	if (presos.length) {
		throw new c.ErroCartao(409, `Portador com compras não sai do cartão (colaborador ${presos.map((p) => p.colaborador).join(', ')}): marque-o como inativo.`, presos.map((p) => `Colaborador ${p.colaborador}: ${n(p.compras)} compra(s)`));
	}
	if (sairao.length) await b.executar(`DELETE FROM ${c.T.portador()} WHERE ID IN (:lista)`, { lista: sairao.map((a) => n(a.id)) }, t);
	const porColab = new Map(atuais.map((a) => [n(a.colaborador), n(a.id)]));
	for (const p of portadores) {
		const repl = { cartao: id, colab: p.colaborador, titular: p.titular, final: p.final, limite: p.limite, ativo: p.ativo };
		if (porColab.has(p.colaborador)) {
			await b.executar(`UPDATE ${c.T.portador()} SET TITULAR = :titular, FINAL = :final, LIMITE = :limite, ATIVO = :ativo WHERE ID = :id`, { ...repl, id: porColab.get(p.colaborador) }, t);
		} else {
			await b.inserir(`INSERT INTO ${c.T.portador()} (CARTAO_ID, COLABORADOR_ID, TITULAR, FINAL, LIMITE, ATIVO) VALUES (:cartao, :colab, :titular, :final, :limite, :ativo)`, repl, t);
		}
	}
}

/** Inclui o cartão. Devolve { id, depois }. */
async function incluir(corpo, { usuario = 0 } = {}) {
	const d = normalizar(corpo);
	const erros = problemas(d);
	return b.emTransacao(null, async (t) => {
		if (!erros.length) erros.push(...(await problemasDoBanco(t, d)));
		if (erros.length) throw new c.ErroCartao(422, erros.join(' '), erros);
		const agora = c.agoraTexto();
		const id = await b.inserir(`INSERT INTO ${c.T.cartao()} (FILIAL, DESCRICAO, EMISSOR_ID, FINAL, BANDEIRA, LIMITE, DIA_FECHAMENTO, DIA_VENCIMENTO, CONTA_ID,
				TIPO_PAGAMENTO_ID, PLANO_COMPRAS_ID, CENTRO_CUSTO_ID, PLANO_JUROS_ID, PLANO_IOF_ID, PLANO_MULTA_ID, PLANO_TARIFA_ID, COMPROVANTE_OBRIGATORIO,
				LIMITE_ACAO, APROVACAO_ALCADA, DATA_INICIO, ATIVO, OBSERVACAO, CRIADO_EM, CRIADO_POR, ATUALIZADO_EM)
			VALUES (:filial, :descricao, :emissor, :final, :bandeira, :limite, :fech, :venc, :conta, :tipo, :plano_compras, :centro, :plano_juros, :plano_iof,
				:plano_multa, :plano_tarifa, :comprovante, :acao, :aprovacao, :inicio, :ativo, :observacao, :agora, :usuario, :agora)`, { ...valoresBanco(d), agora, usuario: n(usuario) || null }, t);
		await gravarPortadores(t, id, d.portadores);
		return { id, depois: await detalhe(t, id) };
	});
}

/** Altera o cartão. Devolve { antes, depois }. */
async function alterar(id, corpo) {
	const d = normalizar(corpo);
	const erros = problemas(d);
	return b.emTransacao(null, async (t) => {
		const antes = await detalhe(t, id);
		if (!antes) throw new c.ErroCartao(404, 'Cartão corporativo não encontrado.');
		if (!erros.length) erros.push(...(await problemasDoBanco(t, d, n(id))));
		// A empresa não muda depois que o cartão tem movimento (os títulos já gravados são dela)
		if (d.filial !== n(antes.filial)) {
			const [mov] = await b.consultar(`SELECT COUNT(*) AS qtd FROM ${c.T.fatura()} WHERE CARTAO_ID = :id`, { id: n(id) }, t);
			if (n(mov.qtd) > 0) erros.push('A empresa do cartão não muda depois que ele tem faturas (os títulos já lançados são dela).');
		}
		if (erros.length) throw new c.ErroCartao(422, erros.join(' '), erros);
		await b.executar(`UPDATE ${c.T.cartao()} SET FILIAL = :filial, DESCRICAO = :descricao, EMISSOR_ID = :emissor, FINAL = :final, BANDEIRA = :bandeira,
				LIMITE = :limite, DIA_FECHAMENTO = :fech, DIA_VENCIMENTO = :venc, CONTA_ID = :conta, TIPO_PAGAMENTO_ID = :tipo, PLANO_COMPRAS_ID = :plano_compras,
				CENTRO_CUSTO_ID = :centro, PLANO_JUROS_ID = :plano_juros, PLANO_IOF_ID = :plano_iof, PLANO_MULTA_ID = :plano_multa, PLANO_TARIFA_ID = :plano_tarifa,
				COMPROVANTE_OBRIGATORIO = :comprovante, LIMITE_ACAO = :acao, APROVACAO_ALCADA = :aprovacao, DATA_INICIO = :inicio, ATIVO = :ativo, OBSERVACAO = :observacao, ATUALIZADO_EM = :agora
			WHERE ID = :id`, { ...valoresBanco(d), agora: c.agoraTexto(), id: n(id) }, t);
		await gravarPortadores(t, n(id), d.portadores);
		// Mudou o modo de aprovação: os itens em aberto voltam para a montagem da cadeia da alçada, que decide pelo modo novo
		if ((antes.aprovacao_alcada || 'T') !== d.aprovacao_alcada) await require('../alcada/motor').reavaliarCartao(n(id), t);
		return { antes, depois: await detalhe(t, id) };
	});
}

/** Exclui cartões, tudo ou nada: com compra ou fatura responde 409 (inativar). Devolve os excluídos (para o log). */
async function excluir(ids) {
	const lista = [...new Set(ids.map(Number).filter((x) => x > 0))];
	if (!lista.length) throw new c.ErroCartao(422, 'Escolha ao menos um cartão.');
	return b.emTransacao(null, async (t) => {
		const linhas = await b.consultar(`SELECT c.ID AS id, TRIM(c.DESCRICAO) AS descricao,
				(SELECT COUNT(*) FROM ${c.T.compra()} x WHERE x.CARTAO_ID = c.ID) AS compras,
				(SELECT COUNT(*) FROM ${c.T.fatura()} f WHERE f.CARTAO_ID = c.ID) AS faturas
			FROM ${c.T.cartao()} c WHERE c.ID IN (:lista) FOR UPDATE`, { lista }, t);
		if (linhas.length !== lista.length) throw new c.ErroCartao(404, 'Cartão corporativo não encontrado.');
		const presos = linhas.filter((l) => n(l.compras) > 0 || n(l.faturas) > 0);
		if (presos.length) {
			const detalhes = presos.map((l) => `${l.id} - ${l.descricao}: ${n(l.compras)} compra(s) e ${n(l.faturas)} fatura(s)`);
			throw new c.ErroCartao(409, 'Cartão com compras ou faturas não é excluído: inative-o. Nenhum cartão foi excluído.', detalhes);
		}
		const antes = [];
		for (const id of lista) antes.push(await detalhe(t, id));
		await b.executar(`DELETE FROM ${c.T.portador()} WHERE CARTAO_ID IN (:lista)`, { lista }, t);
		await b.executar(`DELETE FROM ${c.T.cartao()} WHERE ID IN (:lista)`, { lista }, t);
		return antes;
	});
}

module.exports = { ROTULOS, normalizar, problemas, problemasDoBanco, incluir, alterar, excluir, detalhe, textoPortadores };
