const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const { PRINCIPAL } = require('../../utils/usos');
const estrutura = require('../compra/produto_estrutura');

/*
 * Engenharia da grade, como as abas Características e Engenharia do cadastro de grades do SAX desktop
 * (u_cadastroGrade.pas): características técnicas (caracteristicas_grade; salvarCaracteristicas 8044-8081), estrutura
 * (com_grade; SalvarSubProdutos 9874-9962) e serviços (com_serv_grade; SalvarServicos 9844-9872). Ao gravar, o que mudou
 * é copiado para os produtos das variações (salvarProdutos 9615-9790): características em carac_prod, estrutura em
 * com_prod (ORIGEM 'ESTRUTURA') e serviços em com_serv; o produto novo recebe também a estrutura dos valores das
 * características da grade (estrutura_item_caracteristica, ORIGEM 'CARACTERISTICA_GRADE').
 *
 * As regras dos componentes são as do cadastro de produtos (compra/produto_estrutura.js: componente com unidade de
 * saída de fator 1, quantidade > 0, perda ≥ 0, sem repetir) e mais: o componente não pode ser uma variação da própria grade.
 * Diferenças deliberadas: a estrutura ou os serviços esvaziados na grade também saem dos produtos (o desktop só copiava
 * quando a lista tinha linhas, e com a lista vazia não apagava nem com_grade).
 * Processos (proces_grade, ComProcGrade.pas) não entram: a tabela não existe nas bases (engepad, demo, cloa).
 */

const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const num = (v) => Number(v) || 0;
const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());
const r7 = (v) => Math.round(num(v) * 1e7) / 1e7;
const numero = (valor) => {
	if (valor === null || valor === undefined || valor === '') return 0;
	if (typeof valor === 'number') return valor;
	const t = String(valor).trim();
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};
const LIMITE_SERVICO = 99999999.99; // com_serv.QUANTIDADE decimal(10,2)

// ---------- Leitura ----------

/** Características técnicas: todas as cadastradas, com o valor e "multiplicar" das marcadas na grade (listaCaracteristicas). */
async function lerCaracteristicas(grade, transaction) {
	const linhas = await consultar(`SELECT c.CODIGO carac, TRIM(c.DESCRICAO) descricao, TRIM(c.UNIDADE) unidade, COALESCE(c.TIPO, 'NUMERO') tipo,
			cg.ID id, cg.VALOR valor, COALESCE(cg.MULT, 'N') mult
		FROM caracteristicas c LEFT JOIN caracteristicas_grade cg ON cg.CARAC = c.CODIGO AND cg.GRADE_ID = :grade
		ORDER BY c.DESCRICAO`, { grade: Number(grade) || 0 }, transaction);
	return linhas.map((l) => ({ carac: Number(l.carac), descricao: l.descricao, unidade: l.unidade || '', tipo: l.tipo, marcada: !!l.id, valor: l.id ? texto(l.valor) : '', mult: l.mult === 'S' ? 'S' : 'N' }));
}

/** Estrutura da grade (com_grade) no formato das linhas do cadastro de produtos, com unidade e custos. */
async function lerEstrutura(grade, transaction) {
	const indice = await estrutura.interno.indiceFinanceiro(transaction);
	const linhas = await consultar(`
		SELECT c.CODIGO id, c.SEQ seq, c.SUBPRODUTO subproduto, c.QUANTIDADE quantidade, COALESCE(c.PERDA, 0) perda,
			TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, TRIM(p.NUM_FABRICANTE) num_fabricante, TRIM(p.NUM_ORIGINAL) num_original,
			u.SIGLA unidade, COALESCE(u.FRACIONAVEL, 'S') fracionavel,
			IF(p.INDEXADO = 'S' AND :indice > 0, p.CUSTO_MEDIO * :indice, p.CUSTO_MEDIO) custo_medio,
			IF(p.INDEXADO = 'S' AND :indice > 0, p.ULT_CUSTO * :indice, p.ULT_CUSTO) ult_custo
		FROM com_grade c
		LEFT JOIN cad_prod p ON p.CODIGO = c.SUBPRODUTO
		LEFT JOIN unid_prod u ON u.CODIGO = (SELECT u2.CODIGO FROM unid_prod u2 WHERE u2.PRODUTO = c.SUBPRODUTO AND u2.PADR_SAI = 'S' ORDER BY u2.ITEM LIMIT 1)
		WHERE c.GRADE = :grade ORDER BY c.SEQ, c.CODIGO`, { grade: Number(grade) || 0, indice }, transaction);
	return linhas.map((l) => {
		const quantidade = num(l.quantidade);
		const perda = num(l.perda);
		const total = quantidade + perda;
		return {
			id: Number(l.id), seq: Number(l.seq), subproduto: Number(l.subproduto), origem: 'ESTRUTURA',
			descricao: l.descricao === null ? null : (l.descricao || ''), existe: l.descricao !== null, ativo: l.ativo === 'N' ? 'N' : 'S',
			num_fabricante: l.num_fabricante || '', num_original: l.num_original || '', unidade: l.unidade || '', fracionavel: l.fracionavel === 'N' ? 'N' : 'S',
			quantidade, perda, perda_percentual: quantidade > 0 && perda > 0 ? r7((perda / quantidade) * 100) : 0, quantidade_total: r7(total),
			custo_medio: num(l.custo_medio), total_custo_medio: r7(total * num(l.custo_medio)), ult_custo: num(l.ult_custo), total_ult_custo: r7(total * num(l.ult_custo)),
			componentes: 0,
		};
	});
}

/** Serviços da grade (com_serv_grade) com a descrição e o custo médio do serviço (listaServicos 6965). */
async function lerServicos(grade, transaction) {
	const linhas = await consultar(`SELECT cs.CODIGO id, cs.SEQ seq, cs.SERVICO servico, cs.QUANTIDADE quantidade, TRIM(s.APLICACAO) descricao, s.CUSTO_MEDIO custo_medio
		FROM com_serv_grade cs LEFT JOIN cad_serv s ON s.CODIGO = cs.SERVICO WHERE cs.GRADE = :grade ORDER BY cs.SEQ, cs.CODIGO`, { grade: Number(grade) || 0 }, transaction);
	return linhas.map((l) => ({ id: Number(l.id), seq: Number(l.seq), servico: Number(l.servico), descricao: l.descricao === null ? null : l.descricao, quantidade: num(l.quantidade), custo_medio: num(l.custo_medio), total: r7(num(l.quantidade) * num(l.custo_medio)) }));
}

/** Custo da engenharia (TotalizaSubProdutosServicos 6300): Σ total dos componentes pelo custo médio + Σ serviços. */
function custoEngenharia(linhas = [], servicos = []) {
	return r7(linhas.reduce((t, l) => t + num(l.total_custo_medio), 0) + servicos.reduce((t, s) => t + num(s.total), 0));
}

async function ler(grade, transaction) {
	const [caracteristicas, linhas, servicos] = await Promise.all([lerCaracteristicas(grade, transaction), lerEstrutura(grade, transaction), lerServicos(grade, transaction)]);
	return { caracteristicas_tecnicas: caracteristicas, estrutura: linhas, servicos, custo_engenharia: custoEngenharia(linhas, servicos) };
}

// ---------- Validação ----------

/** Características técnicas marcadas: { carac, valor, mult }. `lista` ausente = mantém as gravadas. */
async function montarCaracteristicas(lista, atuais, problemas, transaction) {
	if (!Array.isArray(lista)) return { caracteristicas: null, mudou: false };
	const cadastro = await consultar('SELECT CODIGO carac, TRIM(DESCRICAO) descricao, COALESCE(TIPO, \'NUMERO\') tipo FROM caracteristicas', {}, transaction);
	const marcadas = [];
	for (const c of lista) {
		const carac = Number(c && c.carac) || 0;
		const cad = cadastro.find((x) => Number(x.carac) === carac);
		if (!cad) { problemas.push(`Característica técnica ${carac} não encontrada`); continue; }
		const valor = texto(c.valor);
		if (valor.length > 20) problemas.push(`Característica ${cad.descricao}: valor com até 20 caracteres`);
		if (cad.tipo === 'NUMERO' && valor && Number.isNaN(numero(valor))) problemas.push(`Característica ${cad.descricao}: informe um número`);
		if (marcadas.some((m) => m.carac === carac)) continue;
		marcadas.push({ carac, valor, mult: c.mult === 'S' ? 'S' : 'N', descricao: cad.descricao });
	}
	const chaveC = (l) => l.map((c) => `${c.carac}|${c.valor}|${c.mult}`).sort().join(';');
	const mudou = chaveC(marcadas) !== chaveC(atuais.filter((a) => a.marcada));
	return { caracteristicas: marcadas, mudou };
}

/**
 * Estrutura: as regras do cadastro de produtos (montarEstrutura com produto 0) e o componente fora das variações da grade.
 */
async function montarEstruturaGrade(lista, atuais, variacoes, problemas, transaction) {
	const r = await estrutura.interno.montarEstrutura(lista, atuais, 0, problemas, transaction);
	if (r.estrutura) {
		r.estrutura.forEach((l, i) => {
			if (l.subproduto && variacoes.includes(l.subproduto)) problemas.push(`Estrutura, item ${i + 1}: o produto ${l.subproduto} é uma variação desta grade e não pode ser componente dela`);
		});
	}
	return r;
}

/** Serviços: { servico, quantidade }, serviço cadastrado, quantidade > 0, sem repetir. */
async function montarServicos(lista, atuais, problemas, transaction) {
	if (!Array.isArray(lista)) return { servicos: null, mudou: false };
	const servicos = [];
	for (const [i, s] of lista.entries()) {
		const servico = Number(s && s.servico) || 0;
		const quantidade = numero(s && s.quantidade);
		const rotulo = `Serviço, item ${i + 1}`;
		if (!servico) { problemas.push(`${rotulo}: escolha o serviço`); continue; }
		if (Number.isNaN(quantidade) || !(quantidade > 0)) problemas.push(`${rotulo}: a quantidade deve ser maior que zero`);
		else if (quantidade > LIMITE_SERVICO) problemas.push(`${rotulo}: quantidade acima do limite`);
		servicos.push({ servico, quantidade: Math.round(num(quantidade) * 100) / 100 });
	}
	const codigos = [...new Set(servicos.map((s) => s.servico))];
	if (codigos.length) {
		const achados = await consultar('SELECT CODIGO c FROM cad_serv WHERE CODIGO IN (:codigos)', { codigos }, transaction);
		codigos.filter((c) => !achados.some((a) => Number(a.c) === c)).forEach((c) => problemas.push(`Serviço ${c} não encontrado`));
	}
	const repetidos = servicos.filter((s, i) => servicos.findIndex((o) => o.servico === s.servico) !== i).map((s) => s.servico);
	[...new Set(repetidos)].forEach((s) => problemas.push(`Serviços: o serviço ${s} aparece mais de uma vez; some as quantidades em uma linha só`));
	const chaveS = (l) => l.map((s) => `${s.servico}|${r7(s.quantidade)}`).join(';');
	return { servicos, mudou: chaveS(servicos) !== chaveS(atuais) };
}

// ---------- Gravação na grade ----------

async function gravarCaracteristicas(grade, lista, transaction) {
	await executar('DELETE FROM caracteristicas_grade WHERE GRADE_ID = :grade', { grade }, transaction);
	for (const c of lista) {
		await executar('INSERT INTO caracteristicas_grade (GRADE_ID, CARAC, VALOR, MULT) VALUES (:grade, :carac, :valor, :mult)', { grade, ...c }, transaction);
	}
}

async function gravarEstrutura(grade, linhas, transaction) {
	await executar('DELETE FROM com_grade WHERE GRADE = :grade', { grade }, transaction);
	for (const [i, l] of linhas.entries()) {
		await executar('INSERT INTO com_grade (GRADE, SEQ, SUBPRODUTO, QUANTIDADE, PERDA) VALUES (:grade, :seq, :subproduto, :quantidade, :perda)',
			{ grade, seq: i + 1, subproduto: l.subproduto, quantidade: r7(l.quantidade), perda: r7(l.perda) }, transaction);
	}
}

async function gravarServicos(grade, lista, transaction) {
	await executar('DELETE FROM com_serv_grade WHERE GRADE = :grade', { grade }, transaction);
	for (const [i, s] of lista.entries()) {
		await executar('INSERT INTO com_serv_grade (GRADE, SEQ, SERVICO, QUANTIDADE) VALUES (:grade, :seq, :servico, :quantidade)', { grade, seq: i + 1, ...s }, transaction);
	}
}

// ---------- Cópia para os produtos das variações ----------

async function caracteristicasNoProduto(produto, lista, transaction) {
	await executar('DELETE FROM carac_prod WHERE PRODUTO = :produto', { produto }, transaction);
	for (const c of lista) {
		await executar('INSERT INTO carac_prod (PRODUTO, CARAC, VALOR, MULT) VALUES (:produto, :carac, :valor, :mult)', { produto, carac: c.carac, valor: c.valor, mult: c.mult }, transaction);
	}
}

/**
 * Estrutura da grade no produto: troca as linhas de ORIGEM 'ESTRUTURA' (item 1..n) e mantém as que vieram das
 * características ('CARACTERISTICA_GRADE'), que passam para depois da estrutura quando o item coincidiria.
 */
async function estruturaNoProduto(produto, linhas, transaction) {
	await executar("DELETE FROM com_prod WHERE PRODUTO = :produto AND (ORIGEM = 'ESTRUTURA' OR ORIGEM IS NULL)", { produto }, transaction);
	const n = linhas.length;
	if (n) await executar("UPDATE com_prod SET SEQ = SEQ + :n WHERE PRODUTO = :produto AND ORIGEM = 'CARACTERISTICA_GRADE' AND SEQ <= :n", { produto, n }, transaction);
	for (const [i, l] of linhas.entries()) {
		await executar(`INSERT INTO com_prod (PRODUTO, SEQ, SUBPRODUTO, QUANTIDADE, SINCRONIZADO, PERDA, ORIGEM)
			VALUES (:produto, :seq, :subproduto, :quantidade, 0, :perda, 'ESTRUTURA')`, { produto, seq: i + 1, subproduto: l.subproduto, quantidade: r7(l.quantidade), perda: r7(l.perda) }, transaction);
	}
}

async function servicosNoProduto(produto, lista, transaction) {
	await executar('DELETE FROM com_serv WHERE PRODUTO = :produto', { produto }, transaction);
	for (const [i, s] of lista.entries()) {
		await executar('INSERT INTO com_serv (PRODUTO, SEQ, SERVICO, QUANTIDADE) VALUES (:produto, :seq, :servico, :quantidade)', { produto, seq: i + 1, servico: s.servico, quantidade: s.quantidade }, transaction);
	}
}

/**
 * Produto novo da grade: a estrutura cadastrada nos valores das características (estrutura_item_caracteristica), com
 * ORIGEM 'CARACTERISTICA_GRADE' e o item depois da estrutura da grade (salvarProdutos 9718-9790).
 */
async function estruturaDasCaracteristicas(grade, produto, transaction) {
	const linhas = await consultar(`SELECT e.SUBPRODUTO subproduto, e.QUANTIDADE quantidade, COALESCE(e.PERDA, 0) perda
		FROM itens_grade ig
		JOIN itens_carac ic ON ic.CARAC = ig.CARAC AND ic.VALOR = ig.VALOR
		JOIN ${PRINCIPAL}.estrutura_item_caracteristica e ON e.ITEM_CARACTERISTICA_ID = ic.CODIGO
		WHERE ig.GRADE = :grade AND ig.PRODUTO = :produto ORDER BY ic.CODIGO, e.SEQ`, { grade, produto }, transaction).catch((e) => {
		if (e && e.original && e.original.code === 'ER_NO_SUCH_TABLE') return [];
		throw e;
	});
	if (!linhas.length) return 0;
	const [{ seq }] = await consultar('SELECT COALESCE(MAX(SEQ), 0) seq FROM com_prod WHERE PRODUTO = :produto', { produto }, transaction);
	let proximo = Number(seq) || 0;
	for (const l of linhas) {
		const [ja] = await consultar('SELECT 1 FROM com_prod WHERE PRODUTO = :produto AND SUBPRODUTO = :subproduto LIMIT 1', { produto, subproduto: l.subproduto }, transaction);
		if (ja) continue;
		proximo += 1;
		await executar(`INSERT INTO com_prod (PRODUTO, SEQ, SUBPRODUTO, QUANTIDADE, SINCRONIZADO, PERDA, ORIGEM)
			VALUES (:produto, :seq, :subproduto, :quantidade, 0, :perda, 'CARACTERISTICA_GRADE')`, { produto, seq: proximo, subproduto: l.subproduto, quantidade: r7(l.quantidade), perda: r7(l.perda) }, transaction);
	}
	return linhas.length;
}

/** Copia a engenharia para um produto da grade: tudo no produto novo, só o que mudou nos que já existiam. */
async function copiarParaProduto(grade, produto, { novo, caracteristicas, estrutura: linhas, servicos }, transaction) {
	if (caracteristicas && (novo || caracteristicas.mudou)) await caracteristicasNoProduto(produto, caracteristicas.lista, transaction);
	if (linhas && (novo ? linhas.lista.length : linhas.mudou)) await estruturaNoProduto(produto, linhas.lista, transaction);
	if (servicos && (novo ? servicos.lista.length : servicos.mudou)) await servicosNoProduto(produto, servicos.lista, transaction);
	if (novo) await estruturaDasCaracteristicas(grade, produto, transaction);
}

// ---------- Auditoria ----------

const qtd = (v) => Number(r7(v)).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
/** Campos do log: uma linha por característica, componente e serviço. */
function camposLog(eng) {
	const campos = {};
	if (!eng) return campos;
	for (const c of (eng.caracteristicas_tecnicas || []).filter((x) => x.marcada)) campos[`carac_${c.carac}`] = `${c.valor}${c.unidade ? ` ${c.unidade}` : ''}${c.mult === 'S' ? ' (multiplica)' : ''}`;
	for (const l of eng.estrutura || []) campos[`estrutura_${l.subproduto}`] = `${qtd(l.quantidade)}${l.unidade ? ` ${l.unidade}` : ''}${num(l.perda) ? ` + perda ${qtd(l.perda)}` : ''}`;
	for (const s of eng.servicos || []) campos[`servico_${s.servico}`] = qtd(s.quantidade);
	return campos;
}
function rotulosLog(...lista) {
	const rotulos = {};
	for (const eng of lista.filter(Boolean)) {
		for (const c of eng.caracteristicas_tecnicas || []) rotulos[`carac_${c.carac}`] = `Característica técnica: ${c.descricao}`;
		for (const l of eng.estrutura || []) rotulos[`estrutura_${l.subproduto}`] = `Estrutura: ${l.subproduto} - ${l.descricao || '?'}`;
		for (const s of eng.servicos || []) rotulos[`servico_${s.servico}`] = `Serviço: ${s.servico} - ${s.descricao || '?'}`;
	}
	return rotulos;
}

module.exports = {
	ler, lerCaracteristicas, lerEstrutura, lerServicos, custoEngenharia,
	montarCaracteristicas, montarEstruturaGrade, montarServicos,
	gravarCaracteristicas, gravarEstrutura, gravarServicos, copiarParaProduto, camposLog, rotulosLog,
	decodificar: (v) => Number(helper.verificarDecodificarPk(v)) || 0,
};
