const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const balancete = require('./balancete');
const lotes = require('./lote');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil > Demonstrativo anual (SAX desktop: CONTABIL/forms_relatorio/u_relDemonstrativoAnualCondominio.pas, feito
 * para o ALAC). Levantamento e decisões em docs/contabil/demonstrativo_anual/01_levantamento.md.
 *
 * Linhas configuráveis (contabil_demonstrativo_linha, com as contas em contabil_demonstrativo_conta), em ordem:
 *   C contas       uma ou várias contas do plano somadas numa linha (ex.: outras despesas + impostos e taxas);
 *   L líquido      soma das N linhas de contas logo acima (ex.: energia − recuperação de energia);
 *   S subtotal     acumulado de todas as linhas de contas acima;
 *   I informativa  contas mostradas depois do total, fora dele (ex.: receitas de faturamento).
 * Total geral (todas as linhas de contas) e % de cada linha sobre ele são automáticos.
 *
 * Regras (o desktop com as correções aprovadas em 12/12/2026):
 *   - o desktop fixava no código as contas (107, 109, 134, 135, 140, 143, 145, 152, 154, 159, 176, 116) e as linhas de
 *     líquido e subtotal: só servia à base do ALAC; aqui tudo vem da configuração;
 *   - valor do mês = movimento da conta na competência (débitos − créditos: despesa positiva, crédito negativo), todos
 *     os lotes menos os de apuração e encerramento (TIPO_LANCAMENTO A e E), calculado na hora; nada é gravado (o
 *     desktop regravava contabil_saldos dos meses abertos, com a situação do mês escolhido, e depois só lia os
 *     encerrados); competência não encerrada sai marcada como provisória;
 *   - conta sintética soma as analíticas abaixo dela; cada analítica entra em uma linha só: na da conta configurada
 *     mais próxima dela (a recuperação de despesas não conta de novo a energia recuperada que tem linha própria);
 *     uma conta só pode estar em uma linha;
 *   - os meses depois de "até o mês" ficam vazios; o total da linha soma os meses até ele;
 *   - linha de contas zerada no ano só aparece com "contas zeradas" (o desktop escondia também as negativas);
 *   - linha informativa pelo lado natural da primeira conta (receita credora sai positiva), fora do total e do %;
 *   - % sobre o total geral (vazio quando o total é zero; o desktop dividia por zero).
 */

const TIPOS = {
	C: 'Contas',
	L: 'Líquido das linhas acima',
	S: 'Subtotal (acumulado)',
	I: 'Informativa (fora do total)',
};
const MAX_NOME = 80;
const MAX_CONTAS = 200;
const MAX_LINHAS_LIQUIDO = 20;
const MESES_CURTOS = balancete.MESES_CURTOS;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const sn = (v, padrao = 'N') => (['S', 'N'].includes(String(v || '').toUpperCase()) ? String(v).toUpperCase() : padrao);
const comContas = (tipo) => tipo === 'C' || tipo === 'I';
const { ErroLote } = lotes;

/** Texto para a coluna latin1 do banco: traços e aspas tipográficos viram os simples e o que não cabe sai. */
const latin1 = (texto) => String(texto ?? '')
	.replace(/[−‐-―]/g, '-')
	.replace(/[‘’]/g, "'")
	.replace(/[“”]/g, '"')
	.replace(/[^\u0000-ÿ]/g, '')
	.replace(/\s+/g, ' ')
	.trim();

// ---------------------------------------------------------------------------------------------------------------------
// Linhas (configuração)

/** Plano contábil inteiro (com nome) num Map código → conta. */
async function planoPorCodigo() {
	return new Map((await balancete.planoDoBalancete({ todas: true })).map((c) => [c.codigo, c]));
}

/** Contas de uma linha, na ordem em que foram escolhidas, com os dados do plano. */
function contasDaLinha(codigos, plano) {
	return codigos.map((codigo) => {
		const c = plano.get(codigo);
		if (!c) return { conta: codigo, cod_contabil: '', nome: `Conta ${codigo} (não existe mais no plano)`, sintetica: false, natureza: 'D', existe: false };
		return { conta: c.codigo, cod_contabil: c.cod_contabil, nome: c.nome, sintetica: c.ana_sin === 'S', natureza: c.natureza, existe: true };
	});
}

/** Nome mostrado: o digitado; sem ele, o da primeira conta (linhas de contas) ou o tipo. */
function nomeDaLinha(l) {
	if (l.nome) return l.nome;
	if (comContas(l.tipo) && l.contas.length) return l.contas[0].nome;
	return TIPOS[l.tipo];
}

/** Linhas em ordem, com as contas. `id` limita a uma linha. */
async function lerLinhas({ id = 0, plano = null, transaction } = {}) {
	const filtro = id ? 'WHERE l.ID = :id' : '';
	const [linhas, vinculos, oPlano] = await Promise.all([
		consultar(`SELECT l.ID id, l.SEQUENCIA sequencia, l.TIPO tipo, TRIM(l.NOME) nome, l.QTDE_LINHAS qtde,
			(SELECT COUNT(*) FROM contabil_demonstrativo_linha x WHERE x.SEQUENCIA < l.SEQUENCIA OR (x.SEQUENCIA = l.SEQUENCIA AND x.ID <= l.ID)) ordem
			FROM contabil_demonstrativo_linha l ${filtro} ORDER BY l.SEQUENCIA, l.ID`, { id }, transaction),
		consultar(`SELECT c.ID_LINHA linha, c.ID_CONTA conta FROM contabil_demonstrativo_conta c
			WHERE c.ID_LINHA > 0 AND c.ID_CONTA > 0 ${id ? 'AND c.ID_LINHA = :id' : ''} ORDER BY c.ID`, { id }, transaction),
		plano ? Promise.resolve(plano) : planoPorCodigo(),
	]);
	const porLinha = new Map();
	for (const v of vinculos) {
		const lista = porLinha.get(Number(v.linha)) || [];
		if (!lista.includes(Number(v.conta))) lista.push(Number(v.conta));
		porLinha.set(Number(v.linha), lista);
	}
	return linhas.map((l) => {
		const tipo = TIPOS[l.tipo] ? l.tipo : 'C';
		const linha = {
			id: Number(l.id),
			ordem: Number(l.ordem) || 0,
			sequencia: Number(l.sequencia) || 0,
			tipo,
			tipo_texto: TIPOS[tipo],
			nome: l.nome || '',
			qtde_linhas: tipo === 'L' ? Math.min(Math.max(Number(l.qtde) || 2, 1), MAX_LINHAS_LIQUIDO) : null,
			contas: comContas(tipo) ? contasDaLinha(porLinha.get(Number(l.id)) || [], oPlano) : [],
		};
		linha.nome_exibido = nomeDaLinha(linha);
		return linha;
	});
}

async function lerLinhaOuFalhar(id, transaction) {
	const codigo = inteiro(id);
	const [linha] = codigo > 0 ? await lerLinhas({ id: codigo, transaction }) : [];
	if (!linha) throw new ErroLote('nao_encontrado', 'Linha do demonstrativo não encontrada.');
	return linha;
}

/** GET /contabil_demonstrativo_anual/linhas — as linhas com as contas e os tipos possíveis. */
async function listarLinhas() {
	return {
		data: await lerLinhas(),
		tipos: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		max_linhas_liquido: MAX_LINHAS_LIQUIDO,
	};
}

/** Confere os dados da linha; lança ErroLote('invalido') com a lista completa dos problemas. */
async function validarLinha(corpo, { id = 0, transaction } = {}) {
	const b = corpo || {};
	const problemas = [];
	const tipo = String(b.tipo ?? '').toUpperCase();
	if (!TIPOS[tipo]) problemas.push('Escolha o tipo da linha (contas, líquido, subtotal ou informativa).');
	const nome = latin1(b.nome);
	if (nome.length > MAX_NOME) problemas.push(`O nome da linha tem até ${MAX_NOME} caracteres.`);
	if ((tipo === 'L' || tipo === 'S') && !nome) problemas.push('Informe o nome da linha (ex.: "Líquido energia" ou "Subtotal").');
	let qtde = null;
	if (tipo === 'L') {
		qtde = inteiro(b.qtde_linhas ?? 2);
		if (!(qtde >= 1 && qtde <= MAX_LINHAS_LIQUIDO)) problemas.push(`Informe quantas linhas de contas acima o líquido soma (1 a ${MAX_LINHAS_LIQUIDO}).`);
	}
	let validas = [];
	if (comContas(tipo)) {
		const lista = Array.isArray(b.contas) ? b.contas : [];
		const contas = [...new Set(lista.map((c) => inteiro(c && typeof c === 'object' ? c.conta : c)))];
		if (contas.some((c) => !(c > 0))) problemas.push('Há conta inválida na lista.');
		validas = contas.filter((c) => c > 0);
		if (!validas.length) problemas.push('Escolha ao menos uma conta do plano contábil.');
		if (validas.length > MAX_CONTAS) problemas.push(`A linha tem até ${MAX_CONTAS} contas.`);
		if (validas.length) {
			const existentes = new Map((await consultar('SELECT CODIGO codigo, TRIM(COD_CONTABIL) cod, TRIM(NOME) nome FROM plano_contabil WHERE CODIGO IN (:contas)', { contas: validas }, transaction))
				.map((l) => [Number(l.codigo), l]));
			const faltam = validas.filter((c) => !existentes.has(c));
			if (faltam.length) problemas.push(`Conta(s) que não existe(m) no plano contábil: ${faltam.join(', ')}.`);
			// Uma conta só pode estar em uma linha (senão o valor entraria duas vezes no total)
			const usadas = await consultar(`SELECT c.ID_CONTA conta, l.ID id, l.TIPO tipo, TRIM(l.NOME) nome,
				(SELECT COUNT(*) FROM contabil_demonstrativo_linha x WHERE x.SEQUENCIA < l.SEQUENCIA OR (x.SEQUENCIA = l.SEQUENCIA AND x.ID <= l.ID)) ordem
				FROM contabil_demonstrativo_conta c JOIN contabil_demonstrativo_linha l ON l.ID = c.ID_LINHA
				WHERE c.ID_CONTA IN (:contas) AND l.ID <> :id`, { contas: validas, id }, transaction);
			for (const u of usadas) {
				const conta = existentes.get(Number(u.conta));
				const rotulo = conta ? [conta.cod, conta.nome].filter(Boolean).join(' ') : `Conta ${u.conta}`;
				problemas.push(`A conta ${rotulo} já está na linha ${u.ordem}${u.nome ? ` (${u.nome})` : ''}: uma conta só pode estar em uma linha.`);
			}
		}
	}
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return { tipo, nome, qtde, contas: validas };
}

async function gravarContas(id, contas, transaction) {
	await principal.query('DELETE FROM contabil_demonstrativo_conta WHERE ID_LINHA = :id', { replacements: { id }, transaction });
	if (!contas.length) return;
	await principal.query(`INSERT INTO contabil_demonstrativo_conta (ID_LINHA, ID_CONTA) VALUES ${contas.map((_, i) => `(:id, :c${i})`).join(', ')}`, {
		replacements: { id, ...Object.fromEntries(contas.map((c, i) => [`c${i}`, c])) },
		transaction,
	});
}

/** POST /contabil_demonstrativo_anual/linhas — inclui a linha no fim da ordem. Devolve a linha gravada. */
async function incluirLinha(corpo) {
	return principal.transaction(async (transaction) => {
		const d = await validarLinha(corpo, { transaction });
		const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQUENCIA), 0) seq FROM contabil_demonstrativo_linha', {}, transaction);
		const [id] = await principal.query(`INSERT INTO contabil_demonstrativo_linha (SEQUENCIA, TIPO, NOME, QTDE_LINHAS, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:seq, :tipo, :nome, :qtde, NOW(), NOW())`, {
			replacements: { seq: Number(seq) + 1, tipo: d.tipo, nome: d.nome || null, qtde: d.qtde },
			type: QueryTypes.INSERT,
			transaction,
		});
		await gravarContas(id, d.contas, transaction);
		const [linha] = await lerLinhas({ id, transaction });
		return linha;
	});
}

/** PUT /contabil_demonstrativo_anual/linhas/:id — altera tipo, nome, quantidade e contas. { antes, depois }. */
async function alterarLinha(idBruto, corpo) {
	return principal.transaction(async (transaction) => {
		const antes = await lerLinhaOuFalhar(idBruto, transaction);
		const d = await validarLinha(corpo, { id: antes.id, transaction });
		await principal.query(`UPDATE contabil_demonstrativo_linha SET TIPO = :tipo, NOME = :nome, QTDE_LINHAS = :qtde, DATA_ALTERACAO = NOW()
			WHERE ID = :id`, { replacements: { id: antes.id, tipo: d.tipo, nome: d.nome || null, qtde: d.qtde }, transaction });
		await gravarContas(antes.id, d.contas, transaction);
		const [depois] = await lerLinhas({ id: antes.id, transaction });
		return { antes, depois };
	});
}

/** DELETE /contabil_demonstrativo_anual/linhas/:id — exclui a linha e as suas contas. Devolve a linha excluída. */
async function excluirLinha(idBruto) {
	return principal.transaction(async (transaction) => {
		const linha = await lerLinhaOuFalhar(idBruto, transaction);
		const r = { replacements: { id: linha.id }, transaction };
		await principal.query('DELETE FROM contabil_demonstrativo_conta WHERE ID_LINHA = :id', r);
		await principal.query('DELETE FROM contabil_demonstrativo_linha WHERE ID = :id', r);
		return linha;
	});
}

/**
 * PUT /contabil_demonstrativo_anual/linhas/ordem — nova ordem ({ ids: [...] } com todas as linhas). Devolve as linhas
 * que mudaram de posição ({ id, nome, antes, depois }) para a auditoria.
 */
async function ordenarLinhas(corpo) {
	return principal.transaction(async (transaction) => {
		const ids = (Array.isArray(corpo && corpo.ids) ? corpo.ids : []).map(inteiro);
		const atuais = await lerLinhas({ transaction });
		const mesmos = ids.length === atuais.length && new Set(ids).size === ids.length && atuais.every((l) => ids.includes(l.id));
		if (!mesmos) throw new ErroLote('invalido', 'Envie a nova ordem com todas as linhas do demonstrativo, cada uma uma vez.');
		const mudaram = [];
		for (const [i, id] of ids.entries()) {
			const linha = atuais.find((l) => l.id === id);
			await principal.query('UPDATE contabil_demonstrativo_linha SET SEQUENCIA = :seq WHERE ID = :id', { replacements: { seq: i + 1, id }, transaction });
			if (linha.ordem !== i + 1) mudaram.push({ id, nome: linha.nome_exibido, antes: linha.ordem, depois: i + 1 });
		}
		return mudaram;
	});
}

/** Texto da linha para o log de alterações. */
function paraLog(l) {
	return {
		ordem: l.ordem,
		tipo: TIPOS[l.tipo],
		nome: l.nome || '',
		qtde_linhas: l.tipo === 'L' ? l.qtde_linhas : '',
		contas: l.contas.map((c) => [c.cod_contabil, c.nome].filter(Boolean).join(' ')).join('; '),
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// Demonstrativo

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial) > 0 ? inteiro(q.filial) : 0;
	let empresa = null;
	if (!filial) problemas.push('Escolha a empresa.');
	else {
		empresa = await balancete.empresaDoFiltro(filial);
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const exercicio = inteiro(q.exercicio);
	if (!(exercicio > 1900 && exercicio < 2100)) problemas.push('Informe o ano (4 dígitos).');
	let mes = q.mes === undefined || q.mes === '' ? null : inteiro(q.mes);
	if (mes !== null && !(mes >= 1 && mes <= 12)) problemas.push('Informe até que mês mostrar (1 a 12).');
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	if (mes === null) mes = await mesPadrao(filial, exercicio);
	return { filial, empresa, exercicio, mes, zeradas: sn(q.zeradas) };
}

/** "Até o mês" padrão: o último encerrado no ano; sem nenhum, o mês atual (ano corrente) ou dezembro (anos passados). */
async function mesPadrao(filial, exercicio, dia = balancete.hoje()) {
	const [u] = await consultar(`SELECT MAX(COMPETENCIA) mes FROM contabil_competencia WHERE FILIAL = :filial AND EXERCICIO = :exercicio AND STATUS = 'E'`,
		{ filial, exercicio });
	const ultimo = Number(u && u.mes) || 0;
	if (ultimo) return ultimo;
	return balancete.ultimoMesDoAnual(exercicio, dia) || 1;
}

/** Movimento por conta e mês (débitos − créditos, em centavos), sem apuração e encerramento: Map(conta → [12]). */
async function movimentoPorMes(filial, exercicio, ate) {
	const parte = (coluna, valor) => `SELECT ${coluna} conta, lo.COMPETENCIA mes, ${valor} valor
		FROM contabil_lote_mvto m JOIN contabil_lote lo ON lo.ID_LOTE = m.LIG_ID_LOTE
		WHERE m.ID_MVTO <> 0 AND lo.FILIAL = :filial AND lo.EXERCICIO = :exercicio AND lo.COMPETENCIA BETWEEN 1 AND :ate
		AND COALESCE(m.TIPO_LANCAMENTO, 'D') NOT IN ('A', 'E') AND ${coluna} > 0`;
	const linhas = await consultar(`SELECT x.conta, x.mes, SUM(x.valor) valor FROM (
		${parte('m.LIG_ID_DEBITO', 'm.VALOR')}
		UNION ALL
		${parte('m.LIG_ID_CREDITO', '-m.VALOR')}
	) x GROUP BY x.conta, x.mes`, { filial, exercicio, ate });
	const mapa = new Map();
	for (const l of linhas) {
		const conta = Number(l.conta);
		const mes = Number(l.mes);
		if (!(mes >= 1 && mes <= 12)) continue;
		const lista = mapa.get(conta) || new Array(12).fill(0);
		lista[mes - 1] += centavos(l.valor);
		mapa.set(conta, lista);
	}
	return mapa;
}

/**
 * A linha de cada analítica: a da conta configurada mais próxima dela (ela mesma ou a sintética mais funda acima).
 * Devolve Map(analítica → id da linha).
 */
function linhaDasAnaliticas(linhas, plano) {
	const configuradas = []; // { cod_contabil, codigo, linha }
	for (const l of linhas) {
		if (!comContas(l.tipo)) continue;
		for (const c of l.contas) if (c.existe) configuradas.push({ cod: c.cod_contabil, codigo: c.conta, linha: l.id });
	}
	const mapa = new Map();
	for (const conta of plano.values()) {
		if (conta.ana_sin === 'S') continue;
		let escolhida = null;
		for (const c of configuradas) {
			const cobre = c.codigo === conta.codigo || (c.cod && balancete.abaixoDe(conta.cod_contabil, c.cod));
			if (cobre && (!escolhida || c.cod.length > escolhida.cod.length || c.codigo === conta.codigo)) escolhida = c;
			if (escolhida && escolhida.codigo === conta.codigo) break;
		}
		if (escolhida) mapa.set(conta.codigo, escolhida.linha);
	}
	return mapa;
}

const somar = (a, b) => a.map((v, i) => v + b[i]);
const zeros = () => new Array(12).fill(0);

/**
 * Monta o demonstrativo a partir dos dados lidos (sem banco):
 *   linhas: configuração (lerLinhas); plano: Map do plano contábil; movimento: Map(conta → [12] centavos);
 *   f: filtros ({ mes, zeradas }).
 * Devolve { linhas, total, informativas, contas_fora }.
 */
function montar({ linhas, plano, movimento, f }) {
	const ate = f.mes;
	const dono = linhaDasAnaliticas(linhas, plano);
	const porLinha = new Map(linhas.map((l) => [l.id, zeros()]));
	const fora = [];
	for (const [conta, valores] of movimento) {
		const id = dono.get(conta);
		if (id) porLinha.set(id, somar(porLinha.get(id), valores));
		else {
			const c = plano.get(conta);
			if (c && c.tipo === 'R' && valores.some((v) => v !== 0)) fora.push({ conta, cod_contabil: c.cod_contabil, nome: c.nome, total: reais(valores.reduce((a, v) => a + v, 0)) });
		}
	}

	// Valores de cada linha, na ordem da configuração
	const contasAcima = []; // valores das linhas de contas (C) já passadas
	const calculadas = linhas.map((l) => {
		let valores;
		if (l.tipo === 'C') valores = porLinha.get(l.id);
		else if (l.tipo === 'I') {
			// Informativa: pelo lado natural da primeira conta (receita credora sai positiva)
			const credora = l.contas.length && l.contas[0].natureza === 'C';
			valores = porLinha.get(l.id).map((v) => (credora ? -v : v));
		}
		else if (l.tipo === 'L') valores = contasAcima.slice(-l.qtde_linhas).reduce(somar, zeros());
		else valores = contasAcima.reduce(somar, zeros());
		if (l.tipo === 'C') contasAcima.push(valores);
		return { l, valores };
	});
	const geral = contasAcima.reduce(somar, zeros());
	const totalGeral = geral.reduce((a, v) => a + v, 0);

	const mesesVisiveis = (valores) => valores.map((v, i) => (i < ate ? reais(v) : null));
	const somaAte = (valores) => valores.slice(0, ate).reduce((a, v) => a + v, 0);
	const percentual = (total) => (totalGeral ? Math.round((total / totalGeral) * 10000) / 100 : null);

	const saida = [];
	const informativas = [];
	for (const { l, valores } of calculadas) {
		const total = somaAte(valores);
		const zerada = valores.slice(0, ate).every((v) => v === 0);
		if (comContas(l.tipo) && zerada && f.zeradas !== 'S') continue;
		const linha = {
			id: l.id,
			tipo: l.tipo,
			nome: l.nome_exibido,
			cod_contabil: comContas(l.tipo) && l.contas.length ? l.contas[0].cod_contabil : '',
			contas: comContas(l.tipo) ? l.contas.map((c) => ({ conta: c.conta, cod_contabil: c.cod_contabil, nome: c.nome })) : [],
			valores: mesesVisiveis(valores),
			total: reais(total),
			percentual: l.tipo === 'I' ? null : percentual(total),
			destaque: l.tipo === 'L' || l.tipo === 'S',
		};
		if (l.tipo === 'I') informativas.push(linha);
		else saida.push(linha);
	}
	fora.sort((a, b) => (a.cod_contabil < b.cod_contabil ? -1 : a.cod_contabil > b.cod_contabil ? 1 : 0));
	return {
		linhas: saida,
		total: { nome: 'Total', valores: mesesVisiveis(geral), total: reais(totalGeral), percentual: totalGeral ? 100 : null },
		informativas,
		contas_fora: fora,
	};
}

/** GET /contabil_demonstrativo_anual — o demonstrativo do ano (filial, exercicio, mes, zeradas). */
async function consultarDemonstrativo(req, q) {
	const f = await lerFiltros(req, q);
	const [linhas, plano, movimento, situacoes] = await Promise.all([
		lerLinhas(),
		planoPorCodigo(),
		movimentoPorMes(f.filial, f.exercicio, f.mes),
		balancete.situacoesDoExercicio(f.filial, f.exercicio),
	]);
	const meses = MESES_CURTOS.map((rotulo, i) => {
		const situacao = situacoes.get(i + 1) || null;
		return {
			mes: i + 1,
			rotulo: `${rotulo}/${f.exercicio}`,
			calculado: i < f.mes,
			situacao,
			situacao_texto: balancete.textoSituacao(situacao),
			provisorio: i < f.mes && situacao !== 'E',
		};
	});
	const base = {
		empresa: f.empresa,
		exercicio: f.exercicio,
		mes: f.mes,
		periodo_texto: `Janeiro a ${balancete.mesAno(f.exercicio * 100 + f.mes)}`,
		filtros: { zeradas: f.zeradas },
		meses,
		provisorio: meses.some((m) => m.provisorio),
	};
	if (!linhas.length) return { ...base, sem_linhas: true, linhas: [], total: null, informativas: [], contas_fora: [] };
	return { ...base, sem_linhas: false, ...montar({ linhas, plano, movimento, f }) };
}

/** GET /contabil_demonstrativo_anual/opcoes — empresas liberadas, empresa inicial, ano e mês iniciais e linhas. */
async function opcoes(req) {
	const [base, [{ qtd }]] = await Promise.all([
		lotes.opcoes(req),
		consultar('SELECT COUNT(*) qtd FROM contabil_demonstrativo_linha', {}),
	]);
	const dia = balancete.hoje();
	const exercicio = Number(dia.slice(0, 4));
	const inicial = base.filial_inicial || (base.empresas.length ? base.empresas[0].valor : 0);
	return {
		empresas: base.empresas,
		exigir_empresa: base.exigir_empresa,
		filial_inicial: inicial,
		exercicio_inicial: exercicio,
		mes_inicial: inicial ? await mesPadrao(inicial, exercicio, dia) : Number(dia.slice(5, 7)),
		meses: competenciaFiltros.MESES,
		linhas: Number(qtd) || 0,
		hoje: dia,
	};
}

/** GET /contabil_demonstrativo_anual/mes_padrao — "até o mês" padrão da empresa no ano. */
async function mesInicial(req, q) {
	const filial = inteiro(q.filial);
	const exercicio = inteiro(q.exercicio);
	if (!(filial > 0) || !(exercicio > 1900 && exercicio < 2100)) throw new ErroLote('invalido', 'Informe a empresa e o ano.', { erros: ['Informe a empresa e o ano.'] });
	if (!(await filiais.liberada(req, filial))) {
		const msg = `A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`;
		throw new ErroLote('invalido', msg, { erros: [msg] });
	}
	return { mes: await mesPadrao(filial, exercicio) };
}

module.exports = {
	TIPOS, MAX_LINHAS_LIQUIDO, lerLinhas, listarLinhas, validarLinha, incluirLinha, alterarLinha, excluirLinha, ordenarLinhas,
	paraLog, lerFiltros, mesPadrao, linhaDasAnaliticas, montar, consultarDemonstrativo, opcoes, mesInicial, ErroLote,
};
