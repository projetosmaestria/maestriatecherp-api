const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const visibilidade = require('../../utils/visibilidade_producao');

/*
 * Encerramento da ordem de produção, porte do botão "Encerrar" da CONSULTA de ordens de produção do SAX desktop
 * (u_consultaOrdemProducao.btnEncerrarClick + u_dm_ordem_producao + AjustesEmpenho), numa transação única (uma
 * conexão, bancos _principal/_producao/_publico no mesmo servidor), com rollback completo em erro:
 *
 *   1. confere a OP (FOR UPDATE), PRODUCAO_SEM_OPERACAO, lotes/séries (recusa com 422 quando exige a tela de lotes
 *      do desktop) e balanço de inventário;
 *   2. grava o ajuste de empenho (setor, utilizado e perdido de cada componente; ULTIMO_VALOR), validado como o
 *      AjustesEmpenho.sbValidarSalvarClick (setor zerado, lote em branco com LOTE_OBRIGATORIO, INFORMA_UTILIZADO);
 *   3. entrada (P) do produto acabado no setor do produto acabado: o único setor ativo do usuário ou o da OP (sem
 *      setor na OP, o escolhido na tela); quantidade = a da OP, menos o já encerrado parcialmente (ou o produzido
 *      na última operação); custo unitário = soma(custo × (quantidade + perdido)) / quantidade da OP;
 *   4. custo médio do produto conforme CALC_CUSTO_MEDIO_ORDEM_PRODUC (ALTERAR_AUTOMATICAMENTE, NAO_ALTERAR ou
 *      PERGUNTAR — a tela pergunta; no encerramento automático, sem pergunta, não altera) + historico_custo_produto;
 *   5. baixa (PU) de cada componente com utilizado > 0 no setor do componente (utilizado + perdido);
 *   6. apaga a separação (lotes_series_orca), encerra a OP, fecha o lote de produção e finaliza as operações abertas.
 *
 * Diferenças do desktop (correções): o estoque negativo não é zerado na entrada (só no cálculo do custo médio);
 * fator 0 em prod_setor vale 1; sem linha em prod_setor ela é criada (o desktop perdia o movimento); só as
 * operações ainda abertas são finalizadas (o desktop regravava a data das já finalizadas).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;

class ErroEncerramento extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const q = (sql, replacements, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const exec = (sql, replacements, transaction) => dbPrincipal.query(sql, { replacements, transaction });

function agora() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	const dia = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	const hora = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
	return { dia, hora, dataHora: `${dia} ${hora}` };
}

async function parametros(t) {
	const [p] = await q(`SELECT PRODUCAO_SEM_OPERACAO, CALC_CUSTO_MEDIO_ORDEM_PRODUC, SETOR_PRODUTO_ACABADO_PCP_ID,
		INFORMA_UTILIZADO_AJUSTE_EMPENH, LOTE_OBRIGATORIO FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	return {
		semOperacao: String((p && p.PRODUCAO_SEM_OPERACAO) || 'False').trim().toLowerCase() === 'true',
		custoMedio: String((p && p.CALC_CUSTO_MEDIO_ORDEM_PRODUC) || 'PERGUNTAR').trim().toUpperCase(),
		setorPadrao: numero(p && p.SETOR_PRODUTO_ACABADO_PCP_ID),
		informaTodos: String((p && p.INFORMA_UTILIZADO_AJUSTE_EMPENH) || 'N').trim().toUpperCase() === 'S',
		loteObrigatorio: String((p && p.LOTE_OBRIGATORIO) || 'N').trim().toUpperCase() === 'S',
	};
}

/** Setores ativos que o usuário pode usar (supervisor: todos; os demais: os de setores_vendedor), como o desktop. */
async function setoresDoUsuario(req, t) {
	const livre = req && (req.restrito || helper.ehSupervisor(req.supervisor));
	return q(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s WHERE s.CODIGO > 0 AND s.ATIVO = 'S'
		${livre ? '' : `AND s.CODIGO IN (SELECT sv.COD_SETOR FROM ${PUB()}.setores_vendedor sv WHERE sv.VENDEDOR = :usuario)`} ORDER BY s.NOME`,
	{ usuario: Number(req && req.userId) || 0 }, t);
}

// Unidade de fator 1 do produto (a usada nos movimentos do PCP)
const UNIDADE_BASE = () => `LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1`;

async function lerOp(id, t, bloquear) {
	const [op] = await q(`SELECT o.CODIGO, o.PRODUTO, o.QUANTIDADE, o.SITUACAO, o.FILIAL, o.LOTE_PRODUCAO, o.INICIO,
		IFNULL(o.SETOR_PRODUTO_ACABADO_ID, 0) SETOR_ACABADO,
		IF(o.TERMINO > '1900-01-01', DATE_FORMAT(o.TERMINO, '%Y-%m-%d %H:%i'), '') TERMINO
		FROM ${PROD()}.producoes o WHERE o.CODIGO = :id${bloquear ? ' FOR UPDATE' : ''}`, { id }, t);
	return op || null;
}

async function lerProduto(codigo, t) {
	const [p] = await q(`SELECT p.CODIGO, TRIM(p.DESCRICAO) DESCRICAO, p.CUSTO_MEDIO, p.ULT_CUSTO, p.CONTR_LOTE_SERIE, p.MARCA, p.GRUPO,
		u.SIGLA, u.ITEM ITEM_UNID, u.FATOR_VAL, u.FATOR_QTDE
		FROM ${PUB()}.cad_prod p ${UNIDADE_BASE()} WHERE p.CODIGO = :codigo LIMIT 1`, { codigo }, t);
	return p || null;
}

async function lerComponentes(id, t, bloquear) {
	return q(`SELECT a.ITEM item, a.PRODUTO produto, TRIM(p.DESCRICAO) descricao, a.QUANTIDADE previsto, a.UTILIZADO utilizado, a.PERDIDO perdido,
		a.SETOR setor, a.CUSTO custo, TRIM(a.LOTE_PRODUTO) lote, p.CONTR_LOTE_SERIE lote_serie, p.MARCA marca, p.GRUPO grupo,
		(SELECT TRIM(x.SIGLA) FROM ${PUB()}.unid_prod x WHERE x.PRODUTO = a.PRODUTO AND x.PADR_SAI = 'S' ORDER BY x.ITEM LIMIT 1) unidade,
		u.SIGLA sigla_base, u.ITEM item_unid, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
		FROM ${PROD()}.ajuste_empenho a
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = a.PRODUTO
		${UNIDADE_BASE()}
		WHERE a.PRODUCAO = :id ORDER BY a.ITEM, a.PRODUTO${bloquear ? ' FOR UPDATE' : ''}`, { id }, t);
}

// Quantidade de entrada do produto acabado (MovimentarEstoqueProdutoAcabado, encerramento completo)
async function quantidadeEntrada(op, t) {
	const somaUltima = async (soParcial) => {
		const [r] = await q(`SELECT COALESCE(SUM(b.PRODUZIDO), 0) total FROM ${PROD()}.apontamento a
			JOIN ${PROD()}.apontamento_detalhe b ON b.LIG_ID_OPERACAO = a.COD_BARRAS
			WHERE a.PRODUCAO = :id AND a.PRIORIDADE = (SELECT MAX(x.PRIORIDADE) FROM ${PROD()}.apontamento x WHERE x.PRODUCAO = a.PRODUCAO)
			${soParcial ? "AND b.ENCERRAMENTO_PARCIAL = 'S'" : ''}`, { id: op.CODIGO }, t);
		return numero(r && r.total);
	};
	const parcial = await somaUltima(true);
	if (parcial > 0) return { quantidade: numero(op.QUANTIDADE) - parcial, origem: 'parcial', parcial };
	const produzido = await somaUltima(false);
	if (produzido > 0) return { quantidade: produzido, origem: 'produzido', parcial: 0 };
	return { quantidade: numero(op.QUANTIDADE), origem: 'ordem', parcial: 0 };
}

async function bloqueioBalanco(marca, grupo, setor, t) {
	const r = { marca: numero(marca), grupo: numero(grupo), setor: numero(setor) };
	const [aberto] = await q(`SELECT CODIGO FROM ${PRI()}.balancos WHERE SITUACAO = 'A'
		AND (MARCA = 0 OR MARCA = :marca) AND (GRUPO = 0 OR GRUPO = :grupo) AND (SETOR = 0 OR SETOR = :setor) LIMIT 1`, r, t);
	if (aberto) return `Há um balanço de inventário aberto para a marca ${r.marca}, o grupo ${r.grupo} e/ou o setor ${r.setor}: não é possível movimentar o estoque.`;
	const [encerrado] = await q(`SELECT CODIGO FROM ${PRI()}.balancos WHERE SITUACAO IN ('E', 'R')
		AND (MARCA = 0 OR MARCA = :marca) AND (GRUPO = 0 OR GRUPO = :grupo) AND (SETOR = 0 OR SETOR = :setor)
		AND CONCAT(DATA_ENCER, ' ', HORA_ENCER) > NOW() LIMIT 1`, r, t);
	if (encerrado) return `Não é possível movimentar o estoque com data anterior ao encerramento do último balanço (setor ${r.setor}).`;
	return null;
}

/**
 * Diferença no estoque do setor, pela regra de fatores do desktop. Entrada (P): fator igual soma a quantidade, senão
 * multiplica pelo fator do setor. Saída (PU): fator igual baixa a quantidade; fator de entrada e do setor iguais e > 1
 * divide; senão multiplica pelo fator do setor. Fator 0 no setor vale 1. Positivo = entra; negativo = sai.
 */
function diferencaSetor({ entrada, quantidade, fatorMovimento, fatorSetor, fatorEntrada }) {
	const fs = numero(fatorSetor) || 1;
	const fm = numero(fatorMovimento) || 1;
	let base;
	if (entrada) base = fm === fs ? quantidade : quantidade * fs;
	else if (fm === fs) base = quantidade;
	else if (numero(fatorEntrada) > 1 && fs > 1 && numero(fatorEntrada) === fs) base = quantidade / fs;
	else base = quantidade * fs;
	return arred(entrada ? base : -base);
}

async function lerSetor(produto, setor, t) {
	const [ps] = await q(`SELECT ps.ESTOQUE, ps.FATOR_QTDE,
		(SELECT u.FATOR_QTDE FROM ${PUB()}.unid_prod u WHERE u.PRODUTO = ps.PRODUTO AND u.PADR_ENT = 'S' LIMIT 1) FATOR_ENTRADA
		FROM ${PRI()}.prod_setor ps WHERE ps.PRODUTO = :produto AND ps.SETOR = :setor AND ps.LIG_COD_REFERENCIA = 0 LIMIT 1 FOR UPDATE`, { produto, setor }, t);
	return ps || null;
}

async function aplicarSetor(produto, setor, diferenca, existe, t) {
	if (existe) {
		await exec(`UPDATE ${PRI()}.prod_setor SET ESTOQUE = ESTOQUE + :diferenca WHERE PRODUTO = :produto AND SETOR = :setor AND LIG_COD_REFERENCIA = 0`,
			{ diferenca, produto, setor }, t);
	} else {
		await exec(`INSERT INTO ${PRI()}.prod_setor (SETOR, PRODUTO, LIG_COD_REFERENCIA, FATOR_QTDE, ESTOQUE, LOCAL_PRODUTO) VALUES (:setor, :produto, 0, 1, :diferenca, '')`,
			{ diferenca, produto, setor }, t);
	}
}

async function inserirMovimento(m, t) {
	await exec(`INSERT INTO ${PRI()}.mvto_produtos (
			CHAVE_MVTO, ITEM, TIPO, ENT_SAI, MOV_SALDO, PRODUTO, GRADE, UNIDADE, ITEM_UNID, FATOR_VAL, FATOR_QTDE, QUANTIDADE,
			VALOR_UNITARIO, VALOR_DESCONTO, TOTAL, ALIQ_ICMS, INCI_ICMS, DIFER, JUST_ICMS, JUST_SUBST, ALIQ_VAL_IPI, JUST_IPI,
			DATA_MVTO, HORA_MVTO, PRECO_TABELA, TABELA, CUSTO_MEDIO, ULT_CUSTO, COD_TABELA, SETOR, VEIO_PED, COMPLEMENTO, CANCELADA, ENCERRAMENTO_PARCIAL_ID
		) VALUES (
			:chave, :item, :tipo, :entSai, 'N', :produto, 0, :unidade, :itemUnid, :fatorVal, :fatorQtde, :quantidade,
			:valor, 0, 0, 0, 0, 0, '', '', 0, '',
			:dia, :hora, 0, '', :custo, :custo, 0, :setor, 'N', :complemento, 'N', NULL)`, m, t);
}

/**
 * Dados do encerramento para a tela (GET /ordens_producao/:id/encerramento) e validações comuns. Sem transação de
 * gravação: é a prévia do que será gravado.
 */
async function prever(req, id) {
	const p = await parametros();
	const op = await lerOp(id);
	if (!op) throw new ErroEncerramento(404, `Ordem de produção ${id} não encontrada.`);
	const [produto, componentes, setores, entrada, ops] = await Promise.all([
		lerProduto(op.PRODUTO), lerComponentes(id), setoresDoUsuario(req), quantidadeEntrada(op),
		q(`SELECT SITUACAO FROM ${PROD()}.apontamento WHERE PRODUCAO = :id`, { id }),
	]);
	const todos = await q(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO > 0 ORDER BY NOME`);
	const nomeSetor = (c) => (todos.find((s) => s.codigo === numero(c)) || {}).nome || '';
	const acabado = setores.length === 1 ? setores[0].codigo : numero(op.SETOR_ACABADO);
	const abertas = ops.filter((o) => String(o.SITUACAO).trim().toUpperCase() !== 'FINALIZADO').length;
	return {
		codigo: op.CODIGO, situacao: op.SITUACAO, quantidade: numero(op.QUANTIDADE),
		produto: { codigo: op.PRODUTO, descricao: produto ? produto.DESCRICAO : '', unidade: produto ? produto.SIGLA : '', lote_serie: produto && produto.CONTR_LOTE_SERIE === 'S' },
		entrada,
		setor_acabado: { codigo: acabado, nome: nomeSetor(acabado), escolher: !acabado, sugestao: p.setorPadrao || null },
		setores, todos_setores: todos,
		componentes: componentes.map((c) => ({
			item: c.item, produto: c.produto, descricao: c.descricao, unidade: c.unidade, previsto: numero(c.previsto),
			utilizado: numero(c.utilizado), perdido: numero(c.perdido), setor: numero(c.setor), setor_nome: nomeSetor(c.setor),
			lote: c.lote, lote_serie: c.lote_serie === 'S',
		})),
		operacoes: { total: ops.length, abertas, permite_abertas: p.semOperacao },
		custo_medio: p.custoMedio,
		informa_utilizado_todos: p.informaTodos,
	};
}

/** Valida e normaliza o ajuste enviado pela tela (ou o gravado, sem ajuste). */
function ajusteValidado(componentes, enviado, p, setoresValidos) {
	const porChave = new Map(componentes.map((c) => [`${c.item}:${c.produto}`, c]));
	const ajuste = componentes.map((c) => ({ ...c, utilizado: numero(c.utilizado), perdido: numero(c.perdido), setor: numero(c.setor) }));
	if (Array.isArray(enviado)) {
		const erros = [];
		for (const e of enviado) {
			const c = porChave.get(`${numero(e.item)}:${numero(e.produto)}`);
			if (!c) { erros.push(`Componente ${e.produto} não pertence à ordem.`); continue; }
			const alvo = ajuste.find((a) => a.item === c.item && a.produto === c.produto);
			const util = Number(e.utilizado);
			const perd = Number(e.perdido);
			if (!Number.isFinite(util) || util < 0 || !Number.isFinite(perd) || perd < 0) { erros.push(`Quantidades inválidas em ${c.descricao || c.produto}.`); continue; }
			const setor = numero(e.setor);
			if (setor && !setoresValidos.has(setor)) { erros.push(`Setor ${setor} inválido em ${c.descricao || c.produto}.`); continue; }
			Object.assign(alvo, { utilizado: arred(util), perdido: arred(perd), setor });
		}
		if (erros.length) throw new ErroEncerramento(422, erros.join(' '), { erros });
	}
	// Regras do AjustesEmpenho.sbValidarSalvarClick
	if (ajuste.some((a) => !a.setor && a.utilizado !== 0)) throw new ErroEncerramento(422, 'Existem itens utilizados com o setor zerado: informe o setor de cada componente utilizado.');
	if (p.loteObrigatorio && ajuste.some((a) => (a.lote || '') === '')) {
		throw new ErroEncerramento(422, 'Há itens com o número de lote/série em branco (parâmetro "Lote obrigatório"). Informe os lotes no ajuste de empenho do SAX desktop.');
	}
	const informado = p.informaTodos ? ajuste.length > 0 && ajuste.every((a) => a.utilizado > 0) : ajuste.some((a) => numero(a.previsto) > 0 && a.utilizado > 0);
	if (!informado) throw new ErroEncerramento(422, p.informaTodos
		? 'Para encerrar, informe a quantidade utilizada de todos os componentes (parâmetro "Informar o utilizado de todos os itens no ajuste de empenho").'
		: 'Para encerrar, informe a quantidade utilizada de pelo menos um componente.');
	return ajuste;
}

/**
 * Encerra a OP. opcoes: { req, componentes, setorAcabado, alterarCustoMedio, automatico }.
 * Devolve { sucesso, status, mensagem, movimentosEstoque, ... } (não responde HTTP: usado também pela cascata do apontamento).
 */
async function encerrar(producaoId, opcoes = {}) {
	const { req = null, componentes: enviado = null, setorAcabado = 0, alterarCustoMedio = null, automatico = false } = opcoes;
	const id = Number(producaoId);
	const momento = agora();
	try {
		const resultado = await dbPrincipal.transaction(async (t) => {
			const p = await parametros(t);
			const op = await lerOp(id, t, true);
			if (!op) throw new ErroEncerramento(404, `Ordem de produção ${id} não encontrada.`);
			if (op.SITUACAO === 'E') throw new ErroEncerramento(409, 'Esta ordem de produção já está encerrada.');
			if (!op.INICIO || String(op.INICIO).startsWith('0000')) throw new ErroEncerramento(422, 'Informe a data de início da ordem antes de encerrar.');

			// Operações (PRODUCAO_SEM_OPERACAO)
			const operacoes = await q(`SELECT ID_REGISTRO id, TRIM(COD_BARRAS) cod_barras, SITUACAO situacao FROM ${PROD()}.apontamento WHERE PRODUCAO = :id FOR UPDATE`, { id }, t);
			const abertas = operacoes.filter((o) => String(o.situacao).trim().toUpperCase() !== 'FINALIZADO');
			if (!p.semOperacao) {
				if (!operacoes.length) throw new ErroEncerramento(409, 'Não foi encontrada nenhuma operação para esta ordem de produção. Para encerrar sem operações, o parâmetro "Encerrar a ordem com operações em aberto" precisa estar em "Sim" (Parâmetros > Parâmetros do sistema).');
				if (abertas.length) throw new ErroEncerramento(409, `Existe${abertas.length === 1 ? '' : 'm'} ${abertas.length} operaç${abertas.length === 1 ? 'ão' : 'ões'} não finalizada${abertas.length === 1 ? '' : 's'} nesta ordem de produção. Finalize as operações no Painel de operações ou ligue o parâmetro "Encerrar a ordem com operações em aberto" (Parâmetros > Parâmetros do sistema).`);
			}

			const produto = await lerProduto(op.PRODUTO, t);
			if (!produto) throw new ErroEncerramento(422, `O produto ${op.PRODUTO} da ordem não está cadastrado.`);
			const componentes = await lerComponentes(id, t, true);

			// Lotes/séries: a escolha dos lotes é feita na tela própria do desktop
			const [ls] = await q(`SELECT (SELECT COUNT(*) FROM ${PRI()}.lotes_series_empenho WHERE LIG_ID_PRODUCAO = :id) empenhos`, { id }, t);
			if (produto.CONTR_LOTE_SERIE === 'S' || numero(ls.empenhos) > 0 || componentes.some((c) => c.lote_serie === 'S' && numero(c.utilizado) + numero(c.perdido) > 0)) {
				throw new ErroEncerramento(422, 'Esta ordem tem produto ou componentes com controle de lote/série: os lotes são informados na tela do SAX desktop. Encerre a ordem pelo SAX desktop (PPCP > Ordem de Produção > Encerrar).');
			}

			// Ajuste de empenho
			const setoresValidos = new Set((await q(`SELECT CODIGO FROM ${PRI()}.setores WHERE CODIGO > 0`, {}, t)).map((s) => numero(s.CODIGO)));
			const ajuste = ajusteValidado(componentes, enviado, p, setoresValidos);
			// Setor trocado na tela precisa ser um setor do usuário (setores_vendedor), como a busca de setor do desktop
			const meusSetores = await setoresDoUsuario(req, t);
			const meus = new Set(meusSetores.map((s) => s.codigo));
			const trocados = ajuste.filter((a, i) => a.setor && a.setor !== numero(componentes[i].setor) && !meus.has(a.setor));
			if (trocados.length) throw new ErroEncerramento(422, `Você não tem acesso ao setor escolhido para ${trocados.map((f) => f.descricao || f.produto).join(', ')}.`);

			// Setor do produto acabado: o único setor do usuário, o da OP ou o escolhido na tela (OP sem setor)
			let setor = meusSetores.length === 1 ? meusSetores[0].codigo : numero(op.SETOR_ACABADO);
			if (!setor) {
				setor = numero(setorAcabado);
				if (!setor || !setoresValidos.has(setor)) throw new ErroEncerramento(422, automatico
					? 'A ordem não tem o setor do produto acabado: encerre pela tela Ordens de produção e escolha o setor.'
					: 'Escolha o setor do produto acabado.', { campo: 'setor_acabado' });
			}

			// Balanço de inventário (produto acabado e componentes)
			const baixas = ajuste.filter((a) => a.utilizado > 0);
			for (const [marca, grupo, s] of [[produto.MARCA, produto.GRUPO, setor], ...baixas.map((a) => [a.marca, a.grupo, a.setor])]) {
				const msg = await bloqueioBalanco(marca, grupo, s, t);
				if (msg) throw new ErroEncerramento(409, msg);
			}

			// 2. grava o ajuste de empenho
			for (const a of ajuste) {
				await exec(`UPDATE ${PROD()}.ajuste_empenho ae SET ae.SETOR = :setor, ae.UTILIZADO = :utilizado, ae.PERDIDO = :perdido,
					ae.ULTIMO_VALOR = :utilizado - (SELECT COALESCE(SUM(m.QUANTIDADE), 0) FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :id AND m.PRODUTO = :produto AND m.TIPO = 'PU')
					WHERE ae.PRODUCAO = :id AND ae.PRODUTO = :produto AND ae.ITEM = :item`,
				{ setor: a.setor, utilizado: a.utilizado, perdido: a.perdido, id, produto: a.produto, item: a.item }, t);
			}

			// 3. entrada do produto acabado
			const [custo] = await q(`SELECT COALESCE(SUM(pp.CUSTO * (pp.QUANTIDADE + pp.PERDIDO)) / NULLIF(o.QUANTIDADE, 0), 0) custo
				FROM ${PROD()}.ajuste_empenho pp JOIN ${PROD()}.producoes o ON o.CODIGO = pp.PRODUCAO WHERE pp.PRODUCAO = :id`, { id }, t);
			const custoParcial = arred(custo && custo.custo, 5);
			const { quantidade: qtdEntrada } = await quantidadeEntrada(op, t);
			const fatorAcabado = numero(produto.FATOR_QTDE) || 1;
			const movimentos = [];
			let custoMedio = null;
			if (qtdEntrada > 0) {
				await inserirMovimento({
					chave: id, item: id, tipo: 'P', entSai: 'E', produto: produto.CODIGO, unidade: produto.SIGLA || 'UND', itemUnid: numero(produto.ITEM_UNID),
					fatorVal: numero(produto.FATOR_VAL) || 1, fatorQtde: fatorAcabado, quantidade: arred(qtdEntrada * fatorAcabado), valor: custoParcial,
					dia: momento.dia, hora: momento.hora, custo: custoParcial, setor, complemento: `Ordem Produção: ${id}`,
				}, t);
				const ps = await lerSetor(produto.CODIGO, setor, t);
				const diferenca = diferencaSetor({ entrada: true, quantidade: qtdEntrada, fatorMovimento: fatorAcabado, fatorSetor: ps && ps.FATOR_QTDE });
				await aplicarSetor(produto.CODIGO, setor, diferenca, !!ps, t);
				movimentos.push({ tipo: 'P', produto: produto.CODIGO, setor, quantidade: qtdEntrada, estoque: diferenca });

				// 4. custo médio
				const alterar = p.custoMedio === 'ALTERAR_AUTOMATICAMENTE' || (p.custoMedio !== 'NAO_ALTERAR' && alterarCustoMedio === true);
				if (alterar) {
					const estoqueAntes = Math.max(0, numero(ps && ps.ESTOQUE));
					const novoEstoque = estoqueAntes + diferenca;
					const atual = numero(produto.CUSTO_MEDIO);
					const novo = novoEstoque > 0 ? arred(((estoqueAntes * atual) + (qtdEntrada * custoParcial)) / novoEstoque, 5) : custoParcial;
					await exec(`UPDATE ${PUB()}.cad_prod SET CUSTO_MEDIO = :novo, ULT_CUSTO = :ultimo WHERE CODIGO = :codigo`, { novo, ultimo: custoParcial, codigo: produto.CODIGO }, t);
					await exec(`INSERT INTO ${PRI()}.historico_custo_produto (DATA, ORDEM_PRODUCAO_ID, PRODUTO_ID, QUANTIDADE, VALOR_UNITARIO, VALOR_CUSTO_ATUAL, VALOR_CUSTO_MEDIO_ATUAL, VALOR_CUSTO_MEDIO_NOVO, ESTOQUE_ATUAL)
						VALUES (:dia, :id, :produto, :quantidade, :custo, :custo, :atual, :novo, :estoque)`,
					{ dia: momento.dia, id, produto: produto.CODIGO, quantidade: qtdEntrada, custo: custoParcial, atual, novo, estoque: estoqueAntes }, t);
					custoMedio = { de: atual, para: novo };
				}
			}

			// 5. baixa dos componentes no setor de cada um
			for (const a of baixas) {
				const fm = numero(a.fator_qtde) || 1;
				const total = arred(a.utilizado + a.perdido);
				await inserirMovimento({
					chave: id, item: a.item, tipo: 'PU', entSai: 'S', produto: a.produto, unidade: a.sigla_base || 'UND', itemUnid: numero(a.item_unid),
					fatorVal: numero(a.fator_val) || 1, fatorQtde: fm, quantidade: arred(total * fm), valor: 0,
					dia: momento.dia, hora: momento.hora, custo: 0, setor: a.setor, complemento: `Ordem Produção: ${id}`,
				}, t);
				const ps = await lerSetor(a.produto, a.setor, t);
				const diferenca = diferencaSetor({ entrada: false, quantidade: total, fatorMovimento: fm, fatorSetor: ps && ps.FATOR_QTDE, fatorEntrada: ps && ps.FATOR_ENTRADA });
				await aplicarSetor(a.produto, a.setor, diferenca, !!ps, t);
				movimentos.push({ tipo: 'PU', produto: a.produto, setor: a.setor, quantidade: total, estoque: diferenca });
			}

			// 6. separação, situação, lote de produção e operações
			await exec(`DELETE FROM ${PRI()}.lotes_series_orca WHERE LIG_ID_PRODUCAO = :id`, { id }, t);
			await exec(`UPDATE ${PROD()}.producoes SET SITUACAO = 'E', TERMINO = :termino WHERE CODIGO = :id`, { termino: momento.dataHora, id }, t);
			if (op.LOTE_PRODUCAO) {
				const [l] = await q(`SELECT COUNT(*) total, SUM(SITUACAO = 'E') encerradas FROM ${PROD()}.producoes WHERE LOTE_PRODUCAO = :lote`, { lote: op.LOTE_PRODUCAO }, t);
				if (numero(l.total) === numero(l.encerradas)) await exec(`UPDATE ${PRI()}.lotes_producao SET SITUACAO = 'ENCERRADO' WHERE idlotes_producao = :lote`, { lote: op.LOTE_PRODUCAO }, t);
			}
			if (abertas.length) {
				await exec(`UPDATE ${PROD()}.apontamento SET SITUACAO = 'FINALIZADO', DATA_TERMINO = :dia, HORA_TERMINO = :hora WHERE ID_REGISTRO IN (:ids)`,
					{ dia: momento.dia, hora: momento.hora, ids: abertas.map((o) => o.id) }, t);
				await exec(`UPDATE ${PROD()}.operacao_producao SET SITUACAO = 'FINALIZADA' WHERE PRODUCAO = :id AND COD_BARRAS IN (:barras)`,
					{ id, barras: abertas.map((o) => o.cod_barras) }, t);
			}
			return { op, movimentos, custoMedio, ajuste, componentes, abertas, setor };
		});

		if (req) {
			const nomes = { A: 'Aberta', E: 'Encerrada' };
			const antesAjuste = new Map(resultado.componentes.map((c) => [`${c.item}:${c.produto}`, c]));
			const mudouAjuste = resultado.ajuste.filter((a) => {
				const c = antesAjuste.get(`${a.item}:${a.produto}`);
				return c && (numero(c.utilizado) !== a.utilizado || numero(c.perdido) !== a.perdido || numero(c.setor) !== a.setor);
			}).length;
			await auditoria.registrar(req, {
				tabela: 'producoes', entidade: 'Ordem de produção', registroId: id, acao: 'A',
				antes: { situacao: nomes[resultado.op.SITUACAO], termino: resultado.op.TERMINO, operacoes_finalizadas: '' },
				depois: { situacao: 'Encerrada', termino: momento.dataHora.slice(0, 16), operacoes_finalizadas: resultado.abertas.map((o) => o.id).join(',') },
				rotulos: { situacao: 'Situação', termino: 'Término', operacoes_finalizadas: 'Operações finalizadas no encerramento' },
				descricao: `encerramento${automatico ? ' automático' : ''}; ${resultado.movimentos.length} movimento(s) de estoque${mudouAjuste ? `; ajuste de empenho em ${mudouAjuste} componente(s)` : ''}${resultado.custoMedio ? '; custo médio do produto atualizado' : ''}`,
			});
		}
		return {
			sucesso: true, mensagem: `Ordem de produção ${id} encerrada.`, movimentosEstoque: resultado.movimentos.length,
			movimentos: resultado.movimentos, custoMedioAlterado: !!resultado.custoMedio, setorAcabado: resultado.setor,
		};
	} catch (erro) {
		if (erro instanceof ErroEncerramento) return { sucesso: false, status: erro.status, mensagem: erro.message, ...erro.extra };
		throw erro;
	}
}

/** GET /ordens_producao/:id/encerramento — dados da tela de encerramento (ajuste de empenho, setor, custo médio). */
async function previaHttp(req, res) {
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id));
		if (!(await visibilidade.liberada(req, id, { proprias: true }))) return res.status(404).json({ message: `Ordem de produção ${req.params.id} não encontrada.` });
		res.json(await prever(req, id));
	} catch (erro) {
		if (erro instanceof ErroEncerramento) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao preparar o encerramento da ordem de produção:', erro);
		res.status(500).json({ message: 'Não foi possível carregar o encerramento agora.' });
	}
}

/** POST /ordens_producao/:id/encerrar { componentes?, setor_acabado?, alterar_custo_medio? } (424.06 na rota). */
async function encerrarHttp(req, res) {
	try {
		const id = Number(helper.verificarDecodificarPk(req.params.id));
		if (!(await visibilidade.liberada(req, id, { proprias: true }))) return res.status(404).json({ success: false, message: `Ordem de produção ${req.params.id} não encontrada.` });
		const corpo = req.body || {};
		const r = await encerrar(id, {
			req, componentes: Array.isArray(corpo.componentes) ? corpo.componentes : null, setorAcabado: corpo.setor_acabado,
			alterarCustoMedio: corpo.alterar_custo_medio === true || corpo.alterar_custo_medio === 'S',
		});
		if (!r.sucesso) return res.status(r.status || 400).json({ success: false, message: r.mensagem, campo: r.campo, erros: r.erros });
		res.json({ success: true, message: r.mensagem, movimentos_estoque: r.movimentosEstoque, custo_medio_alterado: r.custoMedioAlterado });
	} catch (erro) {
		console.error('Erro ao encerrar a ordem de produção:', erro);
		res.status(500).json({ success: false, message: 'Não foi possível encerrar a ordem de produção agora. Nada foi gravado.' });
	}
}

module.exports = { encerrar, prever, previaHttp, encerrarHttp, diferencaSetor, lerSetor, aplicarSetor, ErroEncerramento };
