const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const balancete = require('./balancete');
const lotes = require('./lote');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil > Resumo do balancete (SAX desktop: CONTABIL/forms_cadastro/u_cadastroContasResumo.pas e
 * CONTABIL/u_relResumoBalancete.pas, feitos para o ALAC). Levantamento e decisões em
 * docs/contabil/resumo_balancete/01_levantamento.md.
 *
 * Blocos (resumo_contabil) com contas do plano (resumo_contabil_contas). No resumo, cada bloco mostra a soma das suas
 * contas e cada conta o saldo no fim do mês; os blocos entram no resultado conforme a operação (+ soma, - subtrai,
 * N não entra) e, depois do bloco que tiver o nome de uma linha de diferença, aparece o resultado acumulado até ele.
 *
 * Regras (o desktop com as correções aprovadas em 11/12/2026):
 *   - o desktop fixava os blocos 1 a 6 no código (diferença I = 1 + 2 − 3 ...); aqui a operação e a linha de diferença
 *     são de cada bloco (o script_resumo_balancete.sql preenche a regra do desktop nos blocos 1 a 6);
 *   - mensal: uma coluna por empresa liberada ao usuário (ou as escolhidas) e o total; anual: uma coluna por mês com
 *     a soma das empresas (o desktop tinha só "condomínio" = empresa 1 e "publicidade" = as demais);
 *   - saldo calculado na hora, como o balancete: saldo gravado na última competência encerrada + lançamentos depois
 *     dela até o fim do mês; competência não encerrada sai marcada como provisória. Nada é gravado (o desktop gravava
 *     resumo_contabil_saldos só com competências encerradas; a tabela continua só para ele);
 *   - todas as contas acumulam o saldo (inclusive as de resultado), como o saldo gravado no encerramento;
 *   - sinal pela natureza: positivo do lado natural da conta (devedora com saldo devedor, credora com saldo credor),
 *     negativo quando invertido; igual em todas as colunas (o desktop tirava o sinal das colunas e não do total);
 *   - conta sintética no bloco soma todas as analíticas abaixo dela no plano (o desktop somava só as analíticas também
 *     configuradas no bloco); o total do bloco soma cada analítica uma vez só, mesmo que esteja em mais de uma linha;
 *   - o total do bloco usa a natureza da primeira conta do bloco (na ordem do código contábil);
 *   - diferenças iguais no mensal e no anual (o anual do desktop subtraía o bloco 6 na diferença IV).
 */

const MODOS = { mensal: 'Mensal (empresas lado a lado)', anual: 'Anual (mês a mês)' };
const OPERACOES = { '+': 'Soma no resultado', '-': 'Subtrai do resultado', N: 'Não entra no resultado' };
const MAX_NOME = 50;
const MAX_DIFERENCA = 80;
const MAX_CONTAS = 500;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const centavos = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const { ErroLote } = lotes;
const { MESES } = competenciaFiltros;

/**
 * Texto para as colunas latin1 do desktop: traços e aspas tipográficos viram os simples e o que não cabe em latin1 sai
 * (o "−" digitado na linha de diferença virava "?").
 */
const latin1 = (texto) => String(texto ?? '')
	.replace(/[\u2212\u2010-\u2015]/g, '-')
	.replace(/[\u2018\u2019]/g, "'")
	.replace(/[\u201C\u201D]/g, '"')
	.replace(/[^\u0000-\u00FF]/g, '')
	.replace(/\s+/g, ' ')
	.trim();

/** Valor com o sinal pela natureza: positivo do lado natural da conta. `credor`: centavos com o crédito positivo. */
const pelaNatureza = (credor, natureza) => (natureza === 'C' ? credor : -credor);

// ---------------------------------------------------------------------------------------------------------------------
// Blocos

/** Plano contábil inteiro (com nome) num Map código → conta. */
async function planoPorCodigo() {
	return new Map((await balancete.planoDoBalancete({ todas: true })).map((c) => [c.codigo, c]));
}

/** Contas de um bloco, já com os dados do plano, em ordem de código contábil. */
function contasDoBloco(codigos, plano) {
	return codigos
		.map((codigo) => plano.get(codigo) || { codigo, cod_contabil: '', nome: '', ana_sin: 'A', tipo: '', natureza: 'D', ativa: true, inexistente: true })
		.sort(balancete.comparar)
		.map((c) => ({
			conta: c.codigo,
			cod_contabil: c.cod_contabil,
			nome: c.inexistente ? `Conta ${c.codigo} (não existe mais no plano)` : c.nome,
			sintetica: c.ana_sin === 'S',
			tipo: c.tipo,
			natureza: c.natureza,
			ativa: c.ativa,
			existe: !c.inexistente,
		}));
}

/** Blocos em ordem, com as contas. `id` limita a um bloco. */
async function lerBlocos({ id = 0, plano = null, transaction } = {}) {
	const filtro = id ? 'WHERE b.ID = :id' : '';
	const [blocos, vinculos, oPlano] = await Promise.all([
		// ordem: a posição do bloco entre todos (mesmo lendo um só)
		consultar(`SELECT b.ID id, b.SEQUENCIA sequencia, TRIM(b.BLOCO) nome, b.OPERACAO operacao, TRIM(b.DIFERENCA) diferenca,
			(SELECT COUNT(*) FROM resumo_contabil x WHERE x.SEQUENCIA < b.SEQUENCIA OR (x.SEQUENCIA = b.SEQUENCIA AND x.ID <= b.ID)) ordem
			FROM resumo_contabil b ${filtro} ORDER BY b.SEQUENCIA, b.ID`, { id }, transaction),
		consultar(`SELECT c.ID_BLOCO bloco, c.ID_CONTA conta FROM resumo_contabil_contas c
			WHERE c.ID_BLOCO > 0 AND c.ID_CONTA > 0 ${id ? 'AND c.ID_BLOCO = :id' : ''} ORDER BY c.ID`, { id }, transaction),
		plano ? Promise.resolve(plano) : planoPorCodigo(),
	]);
	const porBloco = new Map();
	for (const v of vinculos) {
		const lista = porBloco.get(Number(v.bloco)) || [];
		if (!lista.includes(Number(v.conta))) lista.push(Number(v.conta));
		porBloco.set(Number(v.bloco), lista);
	}
	return blocos.map((b) => {
		const operacao = OPERACOES[b.operacao] ? b.operacao : '+';
		return {
			id: Number(b.id),
			ordem: Number(b.ordem) || 0,
			sequencia: Number(b.sequencia) || 0,
			nome: b.nome || `Bloco ${b.id}`,
			operacao,
			operacao_texto: OPERACOES[operacao],
			diferenca: b.diferenca || '',
			contas: contasDoBloco(porBloco.get(Number(b.id)) || [], oPlano),
		};
	});
}

async function lerBlocoOuFalhar(id, transaction) {
	const codigo = inteiro(id);
	const [bloco] = codigo > 0 ? await lerBlocos({ id: codigo, transaction }) : [];
	if (!bloco) throw new ErroLote('nao_encontrado', 'Bloco do resumo não encontrado.');
	return bloco;
}

/** GET /contabil_resumo_balancete/blocos — os blocos com as contas e as operações possíveis. */
async function listarBlocos() {
	return {
		data: await lerBlocos(),
		operacoes: Object.entries(OPERACOES).map(([valor, texto]) => ({ valor, texto })),
	};
}

/** Confere os dados do bloco; lança ErroLote('invalido') com a lista completa dos problemas. */
async function validarBloco(corpo, { id = 0, transaction } = {}) {
	const b = corpo || {};
	const problemas = [];
	const nome = latin1(b.nome);
	if (!nome) problemas.push('Informe o nome do bloco.');
	else if (nome.length > MAX_NOME) problemas.push(`O nome do bloco tem até ${MAX_NOME} caracteres.`);
	const operacao = String(b.operacao ?? '+').toUpperCase();
	if (!OPERACOES[operacao]) problemas.push('Escolha como o bloco entra no resultado (soma, subtrai ou não entra).');
	const diferenca = latin1(b.diferenca);
	if (diferenca.length > MAX_DIFERENCA) problemas.push(`O nome da linha de diferença tem até ${MAX_DIFERENCA} caracteres.`);
	const lista = Array.isArray(b.contas) ? b.contas : [];
	const contas = [...new Set(lista.map((c) => inteiro(c && typeof c === 'object' ? c.conta : c)))];
	if (contas.some((c) => !(c > 0))) problemas.push('Há conta inválida na lista.');
	if (contas.length > MAX_CONTAS) problemas.push(`O bloco tem até ${MAX_CONTAS} contas.`);
	if (nome) {
		const [repetido] = await consultar(`SELECT ID id FROM resumo_contabil WHERE LOWER(TRIM(BLOCO)) = LOWER(:nome) AND ID <> :id LIMIT 1`,
			{ nome, id }, transaction);
		if (repetido) problemas.push(`Já existe um bloco com o nome "${nome}".`);
	}
	const validas = contas.filter((c) => c > 0);
	if (validas.length) {
		const existentes = new Set((await consultar('SELECT CODIGO codigo FROM plano_contabil WHERE CODIGO IN (:contas)', { contas: validas }, transaction))
			.map((l) => Number(l.codigo)));
		const faltam = validas.filter((c) => !existentes.has(c));
		if (faltam.length) problemas.push(`Conta(s) que não existe(m) no plano contábil: ${faltam.join(', ')}.`);
	}
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return { nome, operacao, diferenca, contas: validas };
}

async function gravarContas(id, contas, transaction) {
	await principal.query('DELETE FROM resumo_contabil_contas WHERE ID_BLOCO = :id', { replacements: { id }, transaction });
	if (!contas.length) return;
	await principal.query(`INSERT INTO resumo_contabil_contas (ID_BLOCO, ID_CONTA) VALUES ${contas.map((_, i) => `(:id, :c${i})`).join(', ')}`, {
		replacements: { id, ...Object.fromEntries(contas.map((c, i) => [`c${i}`, c])) },
		transaction,
	});
}

/** POST /contabil_resumo_balancete/blocos — inclui o bloco no fim da ordem. Devolve o bloco gravado. */
async function incluirBloco(corpo) {
	return principal.transaction(async (transaction) => {
		const d = await validarBloco(corpo, { transaction });
		const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQUENCIA), 0) seq FROM resumo_contabil', {}, transaction);
		const [id] = await principal.query('INSERT INTO resumo_contabil (SEQUENCIA, BLOCO, OPERACAO, DIFERENCA) VALUES (:seq, :nome, :operacao, :diferenca)', {
			replacements: { seq: Number(seq) + 1, nome: d.nome, operacao: d.operacao, diferenca: d.diferenca || null },
			type: QueryTypes.INSERT,
			transaction,
		});
		await gravarContas(id, d.contas, transaction);
		const [bloco] = await lerBlocos({ id, transaction });
		return bloco;
	});
}

/** PUT /contabil_resumo_balancete/blocos/:id — altera nome, operação, linha de diferença e contas. { antes, depois }. */
async function alterarBloco(idBruto, corpo) {
	return principal.transaction(async (transaction) => {
		const antes = await lerBlocoOuFalhar(idBruto, transaction);
		const d = await validarBloco(corpo, { id: antes.id, transaction });
		await principal.query('UPDATE resumo_contabil SET BLOCO = :nome, OPERACAO = :operacao, DIFERENCA = :diferenca WHERE ID = :id', {
			replacements: { id: antes.id, nome: d.nome, operacao: d.operacao, diferenca: d.diferenca || null },
			transaction,
		});
		await gravarContas(antes.id, d.contas, transaction);
		const [depois] = await lerBlocos({ id: antes.id, transaction });
		return { antes, depois };
	});
}

/**
 * DELETE /contabil_resumo_balancete/blocos/:id — exclui o bloco com as suas contas e os saldos que o desktop gravou
 * para ele (resumo_contabil_saldos é recalculado pelo desktop a cada atualização). Devolve o bloco excluído.
 */
async function excluirBloco(idBruto) {
	return principal.transaction(async (transaction) => {
		const bloco = await lerBlocoOuFalhar(idBruto, transaction);
		const r = { replacements: { id: bloco.id }, transaction };
		await principal.query('DELETE FROM resumo_contabil_contas WHERE ID_BLOCO = :id', r);
		await principal.query('DELETE FROM resumo_contabil_saldos WHERE ID_BLOCO = :id', r);
		await principal.query('DELETE FROM resumo_contabil WHERE ID = :id', r);
		return bloco;
	});
}

/**
 * PUT /contabil_resumo_balancete/blocos/ordem — nova ordem ({ ids: [...] } com todos os blocos). Devolve os blocos
 * que mudaram de posição ({ id, nome, antes, depois }) para a auditoria.
 */
async function ordenarBlocos(corpo) {
	return principal.transaction(async (transaction) => {
		const ids = (Array.isArray(corpo && corpo.ids) ? corpo.ids : []).map(inteiro);
		const atuais = await lerBlocos({ transaction });
		const mesmos = ids.length === atuais.length && new Set(ids).size === ids.length && atuais.every((b) => ids.includes(b.id));
		if (!mesmos) throw new ErroLote('invalido', 'Envie a nova ordem com todos os blocos do resumo, cada um uma vez.');
		const mudaram = [];
		for (const [i, id] of ids.entries()) {
			const bloco = atuais.find((b) => b.id === id);
			await principal.query('UPDATE resumo_contabil SET SEQUENCIA = :seq WHERE ID = :id', { replacements: { seq: i + 1, id }, transaction });
			if (bloco.ordem !== i + 1) mudaram.push({ id, nome: bloco.nome, antes: bloco.ordem, depois: i + 1 });
		}
		return mudaram;
	});
}

// ---------------------------------------------------------------------------------------------------------------------
// Resumo

/** Empresas liberadas ao usuário: [{ filial, nome }]. */
async function empresasLiberadas(req) {
	const lista = await competenciaFiltros.empresas(req);
	if (!lista.length) return [];
	const nomes = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome FROM empresas e WHERE e.FILIAL IN (:filiais)`,
		{ filiais: lista.map((e) => e.valor) });
	const porFilial = new Map(nomes.map((n) => [Number(n.filial), n.nome ? String(n.nome).trim() : '']));
	return lista.map((e) => ({ filial: e.valor, nome: porFilial.get(e.valor) || `Empresa ${e.valor}` }));
}

/** Lê e confere os filtros; lança ErroLote('invalido') com a lista completa dos problemas. */
async function lerFiltros(req, q) {
	const problemas = [];
	const modo = MODOS[q.modo] ? q.modo : 'mensal';
	const exercicio = inteiro(q.exercicio);
	if (!(exercicio > 1900 && exercicio < 2100)) problemas.push('Informe o exercício (ano com 4 dígitos).');
	const mes = inteiro(q.mes);
	if (modo === 'mensal' && !(mes >= 1 && mes <= 12)) problemas.push('Informe o mês da competência (1 a 12).');
	const liberadas = await empresasLiberadas(req);
	const pedidas = String(q.filiais ?? '').split(',').map((v) => v.trim()).filter(Boolean);
	let empresas = liberadas;
	if (pedidas.length) {
		const codigos = [...new Set(pedidas.map(inteiro))];
		const fora = codigos.filter((c) => !liberadas.some((e) => e.filial === c));
		if (fora.length) problemas.push(`Empresa(s) que não existe(m) ou não está(ão) liberada(s) para você (Colaboradores > Liberação de filial): ${fora.map((c) => (Number.isNaN(c) ? '?' : c)).join(', ')}.`);
		empresas = liberadas.filter((e) => codigos.includes(e.filial));
	}
	if (!empresas.length && !problemas.length) problemas.push('Nenhuma empresa liberada para você (Colaboradores > Liberação de filial).');
	if (problemas.length) throw new ErroLote('invalido', problemas.join(' '), { erros: problemas });
	return { modo, exercicio, mes: modo === 'mensal' ? mes : 0, empresas };
}

/**
 * Saldo de cada analítica no fim de cada mês (centavos, crédito positivo) de uma empresa:
 * Map(conta → [saldo no fim de meses[0], ...]).
 */
async function saldosNoFimDosMeses(filial, exercicio, meses) {
	const [anteriores, movimento] = await Promise.all([
		balancete.saldosAnteriores(filial, exercicio * 100 + meses[0]),
		balancete.movimentoDosMeses(filial, exercicio, meses[0], meses[meses.length - 1]),
	]);
	const porMes = new Map(); // conta → Map(mes → c − d)
	for (const m of movimento) {
		const conta = Number(m.conta);
		const v = porMes.get(conta) || new Map();
		v.set(Number(m.mes), (v.get(Number(m.mes)) || 0) + centavos(m.creditos) - centavos(m.debitos));
		porMes.set(conta, v);
	}
	const contas = new Set([...anteriores.saldos.keys(), ...porMes.keys()]);
	const saldos = new Map();
	for (const conta of contas) {
		let saldo = anteriores.saldos.get(conta) || 0;
		const v = porMes.get(conta) || new Map();
		saldos.set(conta, meses.map((mes) => {
			saldo += v.get(mes) || 0;
			return saldo;
		}));
	}
	return saldos;
}

/**
 * Monta o resumo a partir dos dados lidos (sem banco):
 *   blocos: lerBlocos(); plano: Map(código → conta); colunas: [{ ... }] com `valor(conta)` = centavos com o crédito
 *   positivo da analítica naquela coluna.
 * Devolve as linhas: bloco (com o total), conta e diferença, cada uma com `valores` (um por coluna, sinal pela natureza).
 */
function montar({ blocos, plano, colunas }) {
	const analiticas = [...plano.values()].filter((c) => c.ana_sin !== 'S');
	const cobertas = (conta) => {
		const c = plano.get(conta);
		if (!c) return [];
		if (c.ana_sin !== 'S') return [c.codigo];
		return analiticas.filter((a) => balancete.abaixoDe(a.cod_contabil, c.cod_contabil)).map((a) => a.codigo);
	};
	const soma = (contas, i) => contas.reduce((t, conta) => t + colunas[i].valor(conta), 0);
	const linhas = [];
	const acumulado = colunas.map(() => 0);
	const avisos = [];
	for (const b of blocos) {
		const contas = b.contas.filter((c) => c.existe);
		if (contas.length !== b.contas.length) avisos.push(`O bloco "${b.nome}" tem conta(s) que não existe(m) mais no plano contábil: ${b.contas.filter((c) => !c.existe).map((c) => c.conta).join(', ')}.`);
		const naturezaDoBloco = contas.length ? contas[0].natureza : 'D';
		const doBloco = [...new Set(contas.flatMap((c) => cobertas(c.conta)))];
		const totais = colunas.map((_, i) => pelaNatureza(soma(doBloco, i), naturezaDoBloco));
		linhas.push({
			tipo: 'bloco', bloco: b.id, nome: b.nome, operacao: b.operacao, operacao_texto: b.operacao_texto, natureza: naturezaDoBloco,
			valores: totais.map(reais),
		});
		for (const c of contas) {
			const lista = cobertas(c.conta);
			linhas.push({
				tipo: 'conta', bloco: b.id, conta: c.conta, cod_contabil: c.cod_contabil, nome: c.nome, sintetica: c.sintetica,
				nivel: balancete.profundidade(c.cod_contabil), natureza: c.natureza, ativa: c.ativa, analiticas: lista.length,
				valores: colunas.map((_, i) => reais(pelaNatureza(soma(lista, i), c.natureza))),
			});
		}
		if (b.operacao !== 'N') totais.forEach((t, i) => { acumulado[i] += b.operacao === '-' ? -t : t; });
		if (b.diferenca) linhas.push({ tipo: 'diferenca', bloco: b.id, nome: b.diferenca, valores: acumulado.map(reais) });
	}
	return { linhas, avisos };
}

/** Último mês do anual: o mês atual no ano corrente, nenhum no futuro, dezembro nos anteriores. */
const ultimoMesDoAnual = (exercicio) => balancete.ultimoMesDoAnual(exercicio);

/** GET /contabil_resumo_balancete — o resumo (modo, exercicio, mes, filiais). */
async function consultarResumo(req, q) {
	const f = await lerFiltros(req, q);
	const mensal = f.modo === 'mensal';
	const ultimo = mensal ? f.mes : ultimoMesDoAnual(f.exercicio);
	const meses = mensal ? [f.mes] : Array.from({ length: ultimo }, (_, i) => i + 1);
	const plano = await planoPorCodigo();
	const blocos = await lerBlocos({ plano });
	const competencia = mensal ? `${String(f.mes).padStart(2, '0')}/${f.exercicio}` : String(f.exercicio);
	const cabecalho = {
		modo: f.modo,
		modo_texto: MODOS[f.modo],
		exercicio: f.exercicio,
		mes: f.mes,
		competencia,
		periodo_texto: mensal ? `Competência ${competencia} (${MESES[f.mes - 1].toLowerCase()})` : `Exercício ${f.exercicio}`,
		empresas: f.empresas,
		sem_blocos: !blocos.length,
		blocos: blocos.length,
	};
	if (!blocos.length || !meses.length) return { ...cabecalho, colunas: [], linhas: [], avisos: [], provisorio: false, data: [] };

	const porEmpresa = await Promise.all(f.empresas.map(async (e) => {
		const [saldos, situacoes] = await Promise.all([
			saldosNoFimDosMeses(e.filial, f.exercicio, meses),
			balancete.situacoesDoExercicio(e.filial, f.exercicio),
		]);
		return { ...e, saldos, situacoes };
	}));
	const saldo = (emp, conta, i) => (emp.saldos.get(conta) || [])[i] || 0;
	const encerrada = (emp, mes) => emp.situacoes.get(mes) === 'E';
	let colunas;
	if (mensal) {
		colunas = porEmpresa.map((emp) => ({
			chave: `empresa_${emp.filial}`,
			rotulo: emp.nome,
			filial: emp.filial,
			provisorio: !encerrada(emp, f.mes),
			situacao_texto: balancete.textoSituacao(emp.situacoes.get(f.mes)),
			valor: (conta) => saldo(emp, conta, 0),
		}));
		if (porEmpresa.length > 1) {
			colunas.push({
				chave: 'total',
				rotulo: 'Total',
				total: true,
				provisorio: colunas.some((c) => c.provisorio),
				valor: (conta) => porEmpresa.reduce((t, emp) => t + saldo(emp, conta, 0), 0),
			});
		}
	} else {
		colunas = meses.map((mes, i) => ({
			chave: `mes_${mes}`,
			rotulo: `${balancete.MESES_CURTOS[mes - 1]}/${f.exercicio}`,
			mes,
			provisorio: porEmpresa.some((emp) => !encerrada(emp, mes)),
			valor: (conta) => porEmpresa.reduce((t, emp) => t + saldo(emp, conta, i), 0),
		}));
	}
	const { linhas, avisos } = montar({ blocos, plano, colunas });
	return {
		...cabecalho,
		colunas: colunas.map(({ valor, ...c }) => c),
		provisorio: colunas.some((c) => c.provisorio),
		avisos,
		total: linhas.length,
		data: linhas,
	};
}

/** GET /contabil_resumo_balancete/opcoes — empresas liberadas, competência inicial, modos e se há blocos. */
async function opcoes(req) {
	const [base, empresas, [{ qtd }]] = await Promise.all([
		balancete.opcoes(req),
		empresasLiberadas(req),
		consultar('SELECT COUNT(*) qtd FROM resumo_contabil', {}),
	]);
	return {
		empresas: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
		competencia_inicial: base.competencia_inicial,
		hoje: base.hoje,
		modos: Object.entries(MODOS).map(([valor, texto]) => ({ valor, texto })),
		meses: MESES,
		blocos: Number(qtd) || 0,
	};
}

/** Texto do bloco para o log de alterações. */
function paraLog(b) {
	return {
		nome: b.nome,
		ordem: b.ordem,
		operacao: OPERACOES[b.operacao],
		diferenca: b.diferenca || '',
		contas: b.contas.map((c) => [c.cod_contabil, c.nome].filter(Boolean).join(' ')).join('; '),
	};
}

module.exports = {
	MODOS, OPERACOES, MAX_CONTAS, pelaNatureza, lerBlocos, listarBlocos, validarBloco, incluirBloco, alterarBloco, excluirBloco,
	ordenarBlocos, lerFiltros, saldosNoFimDosMeses, montar, consultarResumo, opcoes, paraLog, ErroLote,
};
