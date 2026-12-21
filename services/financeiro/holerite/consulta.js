const b = require('../baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const colunasGrid = require('../../../utils/colunas_grid');
const db_financeiro = require('../../../databases/sq_financeiro');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const cat = require('./catalogo');
const regras = require('./regras');

const { ErroHolerite, competencia, digitos, cpfValido, calcularIrrf } = regras;

/*
 * Leituras da consulta de holerites (u_consultaHolerite.pas / u_dm_holerite.pas do desktop): listagem com o pagamento
 * gerado, um holerite com os vencimentos/descontos, o funcionário (salário e CPF), o fornecedor do funcionário pelo
 * CPF (o pagamento vai para o cadastro de fornecedor com o mesmo CPF), a tabela do IRRF e os holerites do lote.
 */

const LIMITE_EXPORTACAO = 20000;
const SEM_TABELA = 'O banco desta empresa não tem os holerites. Atualize o banco pelo MaestriaTech desktop e tente de novo.';

const n = (v) => Number(v) || 0;
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);
const texto = (v) => String(v ?? '').trim();
const data = (v) => {
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
/** CPF/CNPJ só com os dígitos, em SQL (o cadastro grava com e sem pontuação). */
const SO_DIGITOS = (coluna) => `REPLACE(REPLACE(REPLACE(REPLACE(IFNULL(${coluna}, ''), '.', ''), '-', ''), '/', ''), ' ', '')`;

// Tabelas e colunas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura(t = null) {
	const cache = estruturaCache();
	if (!cache.pronta) {
		// SHOW (e não information_schema, que é lento em servidores com muitos bancos)
		const existe = async (tabela) => (await b.consultar(`SHOW TABLES FROM ${b.FIN()} LIKE '${tabela}'`, {}, t)).length > 0;
		const tabelas = await Promise.all(['holerites', 'itens_holerite', 'cad_venc_desc'].map(existe));
		const tabela = tabelas.every(Boolean);
		const somar = tabela ? (await b.consultar(`SHOW COLUMNS FROM ${b.FIN()}.holerites LIKE 'SOMAR_SAL_BASE'`, {}, t)).length > 0 : false;
		Object.assign(cache, { tabela, somar, pronta: true });
	}
	if (!cache.tabela) throw new ErroHolerite(409, SEM_TABELA);
	return cache;
}

const CAMPOS = (est) => `h.CODIGO codigo, h.LIG_ID_FUNC funcionario, IFNULL(v.NOME, '') funcionario_nome, IFNULL(v.CPF, '') cpf,
	h.COMPETENCIA competencia, h.DATA_CADASTRO data_cadastro, h.SAL_BASE salario_base, h.INSS inss, h.FGTS fgts, h.FGTS_MES fgts_mes,
	h.BASE_IRRF base_irrf, h.VALOR_IRRF valor_irrf, h.FAIXA_IRRF faixa_irrf, h.TOTAL_VENC total_vencimentos, h.TOTAL_DESC total_descontos,
	${cat.LIQUIDO} liquido, ${cat.SOMAR(est)} somar_salario_base, IFNULL(h.OBSERVACAO, '') observacao, ${cat.PLANILHA} planilha,
	h.LIG_ID_PAGAR titulo, ${cat.SITUACAO} situacao, IFNULL(p.DOCUMENTO, '') documento, p.FILIAL empresa, IFNULL(e.RAZAO_SOCIAL, '') empresa_nome,
	p.FORNECEDOR fornecedor, IFNULL(f.RAZAO_SOCIAL, '') fornecedor_nome, p.VALOR valor_titulo, p.VALOR_PAGO valor_pago,
	p.VENCIMENTO vencimento, p.DATA_PGTO data_pagamento, p.DATA_LANCAMENTO data_lancamento,
	p.CENTRO_CUSTO plano, IFNULL(pc.NOME, '') plano_nome_puro, IFNULL(pc.COD_CONTABIL, '') plano_contabil,
	p.DEPART centro, IFNULL(d.NOME, '') centro_nome_puro, p.TIPO_PAGAMENTO tipo_pagamento, IFNULL(tr.NOME, '') tipo_pagamento_puro`;

const comCodigo = (codigo, nome) => (n(codigo) > 0 ? `${n(codigo)} - ${nome || 'não encontrado'}` : '');

function formatar(l) {
	const comTitulo = n(l.titulo) > 0 && l.situacao !== 'TITULO_EXCLUIDO';
	return {
		numero: n(l.codigo),
		funcionario: n(l.funcionario),
		funcionario_nome: texto(l.funcionario_nome),
		cpf: texto(l.cpf),
		competencia: texto(l.competencia),
		data_cadastro: data(l.data_cadastro),
		salario_base: n(l.salario_base),
		inss: n(l.inss),
		fgts: n(l.fgts),
		fgts_mes: n(l.fgts_mes),
		base_irrf: n(l.base_irrf),
		valor_irrf: n(l.valor_irrf),
		faixa_irrf: n(l.faixa_irrf),
		total_vencimentos: n(l.total_vencimentos),
		total_descontos: n(l.total_descontos),
		liquido: b.r2(l.liquido),
		somar_salario_base: l.somar_salario_base === 'S' ? 'S' : 'N',
		observacao: texto(l.observacao),
		planilha: l.planilha === 'S' ? 'S' : 'N',
		titulo: n(l.titulo),
		situacao: l.situacao,
		situacao_texto: cat.SITUACOES_PAGAMENTO[l.situacao] || '',
		documento: comTitulo ? texto(l.documento) : '',
		empresa: comTitulo ? n(l.empresa) : 0,
		empresa_nome: comTitulo ? comCodigo(l.empresa, texto(l.empresa_nome)) : '',
		fornecedor: comTitulo ? n(l.fornecedor) : 0,
		fornecedor_nome: comTitulo ? comCodigo(l.fornecedor, texto(l.fornecedor_nome)) : '',
		valor_titulo: comTitulo ? n(l.valor_titulo) : 0,
		valor_pago: comTitulo ? n(l.valor_pago) : 0,
		vencimento: comTitulo ? data(l.vencimento) : '',
		data_pagamento: comTitulo ? data(l.data_pagamento) : '',
		data_lancamento: comTitulo ? data(l.data_lancamento) : '',
		plano: comTitulo ? n(l.plano) : 0,
		plano_nome: comTitulo && n(l.plano) ? [texto(l.plano_contabil), texto(l.plano_nome_puro)].filter(Boolean).join(' / ') : '',
		centro: comTitulo ? n(l.centro) : 0,
		centro_nome: comTitulo && n(l.centro) ? comCodigo(l.centro, texto(l.centro_nome_puro)) : '',
		tipo_pagamento: comTitulo ? n(l.tipo_pagamento) : 0,
		tipo_pagamento_nome: comTitulo && n(l.tipo_pagamento) ? comCodigo(l.tipo_pagamento, texto(l.tipo_pagamento_puro)) : '',
	};
}

/**
 * Busca rápida (como o desktop): todas as palavras no funcionário, na observação, no fornecedor ou no plano do título;
 * uma palavra só também acha pelo código do holerite, do funcionário ou do título, pela competência e pelo CPF.
 */
function condicaoTexto(valor, repl) {
	const palavras = texto(valor).split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const alvo = "CONCAT_WS(' ', v.NOME, h.OBSERVACAO, f.RAZAO_SOCIAL, pc.NOME, pc.COD_CONTABIL)";
	const partes = palavras.map((p, i) => {
		repl[`palavra${i}`] = `%${escaparLike(p)}%`;
		return `${alvo} LIKE :palavra${i}`;
	});
	const ou = [`(${partes.join(' AND ')})`];
	if (palavras.length === 1) {
		const p = palavras[0];
		const comp = competencia(p);
		if (comp) { repl.textoCompetencia = comp; ou.push('h.COMPETENCIA = :textoCompetencia'); }
		if (/^\d{1,10}$/.test(p)) {
			repl.textoNumero = Number(p);
			ou.push('h.CODIGO = :textoNumero', 'h.LIG_ID_FUNC = :textoNumero', 'h.LIG_ID_PAGAR = :textoNumero');
		}
		if (digitos(p).length === 11) { repl.textoCpf = digitos(p); ou.push(`${SO_DIGITOS('v.CPF')} = :textoCpf`); }
	}
	return `(${ou.join(' OR ')})`;
}

function condicaoAvancada(avancado, est) {
	try {
		const compilado = compilar(avancado, cat.campos(est), { permitido: () => true });
		return compilado.sql ? sqlComValores(compilado, (v) => db_financeiro.escape(v)) : null;
	} catch (erro) {
		if (erro instanceof ErroFiltro) throw new ErroHolerite(422, erro.message, { erros: [erro.message] });
		throw erro;
	}
}

const CONDICAO_SITUACAO = {
	SEM_PAGAMENTO: 'h.LIG_ID_PAGAR <= 0',
	COM_PAGAMENTO: 'h.LIG_ID_PAGAR > 0',
	PAGOS: `h.LIG_ID_PAGAR > 0 AND ${cat.PAGO}`,
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, h.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, h.CODIGO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: os mais recentes primeiro
	return 'h.CODIGO DESC';
}

/**
 * Condições da listagem (texto, competencia, funcionario, situacao, avancado). A situação fica de fora de `base`
 * para o resumo por situação não mudar ao escolher um segmento.
 */
function condicoes(q, est) {
	const repl = {};
	const base = [condicaoTexto(q.texto, repl)];
	const comp = competencia(q.competencia);
	if (comp) { repl.competencia = comp; base.push('h.COMPETENCIA = :competencia'); }
	if (n(q.funcionario) > 0) { repl.funcionario = n(q.funcionario); base.push('h.LIG_ID_FUNC = :funcionario'); }
	if (q.avancado) base.push(condicaoAvancada(q.avancado, est));
	const situacao = CONDICAO_SITUACAO[q.situacao] ? q.situacao : 'TODOS';
	return { repl, base: base.filter(Boolean), situacao };
}
const where = (lista) => (lista.length ? `WHERE ${lista.join(' AND ')}` : '');

/**
 * Listagem: { total, data, resumo } (texto, competencia, funcionario, situacao, avancado, colunas, ordem, offset,
 * limit, somente_total). resumo: quantidades por situação e somas de líquido, vencimentos e descontos do que atende.
 */
async function listar(q = {}) {
	const est = await estrutura();
	const { repl, base, situacao } = condicoes(q, est);
	const condicao = where(situacao === 'TODOS' ? base : [...base, CONDICAO_SITUACAO[situacao]]);
	if (q.somente_total === '1') {
		const [c] = await b.consultar(`SELECT COUNT(*) total ${cat.FROM()} ${condicao}`, repl);
		return { total: n(c.total) };
	}
	const [r] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(h.LIG_ID_PAGAR <= 0), 0) sem_pagamento,
			COALESCE(SUM(h.LIG_ID_PAGAR > 0), 0) com_pagamento, COALESCE(SUM(h.LIG_ID_PAGAR > 0 AND ${cat.PAGO}), 0) pagos
		${cat.FROM()} ${where(base)}`, repl);
	const [somas] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(${cat.LIQUIDO}), 0) liquido, COALESCE(SUM(h.TOTAL_VENC), 0) vencimentos,
			COALESCE(SUM(h.TOTAL_DESC), 0) descontos ${cat.FROM()} ${condicao}`, repl);
	const resumo = {
		todos: n(r.total), sem_pagamento: n(r.sem_pagamento), com_pagamento: n(r.com_pagamento), pagos: n(r.pagos),
		liquido: b.r2(somas.liquido), vencimentos: b.r2(somas.vencimentos), descontos: b.r2(somas.descontos),
	};

	const catalogo = cat.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_EXPORTACAO) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${CAMPOS(est)}${extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('')}
		${cat.FROM()} ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl);
	// com_itens=1: vencimentos/descontos de cada holerite (relatório com os itens), lidos em lotes
	const itens = q.com_itens === '1' ? await itensDeVarios(linhas.map((l) => n(l.codigo))) : null;
	return {
		total: n(somas.total),
		resumo,
		data: linhas.map((l) => {
			const r = formatar(l);
			for (const c of extras) r[`col_${c}`] = n(l[`col_${c}`]);
			if (itens) r.itens = itens.get(n(l.codigo)) || [];
			return r;
		}),
	};
}

const SQL_ITENS = () => `SELECT i.LIG_ID_HOLERITE holerite, i.ITEM item, i.COD_VENC_DESC evento, IFNULL(c.DESCRICAO, '') descricao,
		IFNULL(c.REFERENCIA, '') referencia, IF(c.VENC_DESC = 'D', 'D', 'V') tipo, i.VENCIMENTO vencimento, i.DESCONTO desconto
	FROM ${b.FIN()}.itens_holerite i LEFT JOIN ${b.FIN()}.cad_venc_desc c ON c.CODIGO = i.COD_VENC_DESC`;
const formatarItem = (i) => ({
	item: n(i.item), evento: n(i.evento), descricao: texto(i.descricao) || `Vencimento/desconto ${n(i.evento)} (não encontrado)`,
	referencia: texto(i.referencia), tipo: i.tipo, vencimento: n(i.vencimento), desconto: n(i.desconto),
});

/** Vencimentos/descontos do holerite na ordem do item. */
async function itensDe(codigo, t = null) {
	const linhas = await b.consultar(`${SQL_ITENS()} WHERE i.LIG_ID_HOLERITE = :codigo ORDER BY i.ITEM, i.CODIGO`, { codigo: n(codigo) }, t);
	return linhas.map(formatarItem);
}

/** Itens de vários holerites: Map código → itens (consultas de até 1.000 holerites). */
async function itensDeVarios(codigos) {
	const mapa = new Map();
	for (let i = 0; i < codigos.length; i += 1000) {
		const lote = codigos.slice(i, i + 1000);
		if (!lote.length) continue;
		const linhas = await b.consultar(`${SQL_ITENS()} WHERE i.LIG_ID_HOLERITE IN (:lote) ORDER BY i.LIG_ID_HOLERITE, i.ITEM, i.CODIGO`, { lote });
		for (const l of linhas) {
			if (!mapa.has(n(l.holerite))) mapa.set(n(l.holerite), []);
			mapa.get(n(l.holerite)).push(formatarItem(l));
		}
	}
	return mapa;
}

/** Holerite com os itens, ou null. `travar` (dentro da transação) usa FOR UPDATE no holerite. */
async function ler(codigo, t = null, { travar = false } = {}) {
	const est = await estrutura(t);
	if (travar) {
		const [existe] = await b.consultar(`SELECT CODIGO FROM ${b.FIN()}.holerites WHERE CODIGO = :codigo FOR UPDATE`, { codigo: n(codigo) }, t);
		if (!existe) return null;
	}
	const [l] = await b.consultar(`SELECT ${CAMPOS(est)} ${cat.FROM()} WHERE h.CODIGO = :codigo`, { codigo: n(codigo) }, t);
	if (!l) return null;
	return { ...formatar(l), itens: await itensDe(l.codigo, t) };
}

async function lerOuFalhar(codigo, t = null, opcoes = {}) {
	const h = await ler(codigo, t, opcoes);
	if (!h) throw new ErroHolerite(404, `Holerite ${n(codigo)} não encontrado.`);
	return h;
}

/**
 * Fornecedores com o CPF de cada funcionário (o desktop procurava em cad_forn.CNPJ com LIKE e pegava o primeiro):
 * Map cpf (dígitos) → { codigo, nome, quantidade }. Entre vários, o ativo de menor código.
 */
async function fornecedoresPorCpf(cpfs, t = null) {
	const lista = [...new Set((cpfs || []).map(digitos).filter((c) => c.length === 11))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const linhas = await b.consultar(`SELECT f.CODIGO codigo, IFNULL(f.RAZAO_SOCIAL, '') nome, ${SO_DIGITOS('f.CNPJ')} cpf,
			IF(IFNULL(f.ATIVO, 'S') = 'N', 1, 0) inativo
		FROM ${b.PUB()}.cad_forn f WHERE ${SO_DIGITOS('f.CNPJ')} IN (:lista) ORDER BY inativo, f.CODIGO`, { lista }, t);
	for (const l of linhas) {
		const atual = mapa.get(l.cpf);
		if (atual) atual.quantidade += 1;
		else mapa.set(l.cpf, { codigo: n(l.codigo), nome: texto(l.nome), inativo: n(l.inativo) === 1, quantidade: 1 });
	}
	return mapa;
}

/** Funcionário para o cadastro: nome, salário (remuneração 1), CPF (e se é válido) e o fornecedor com o CPF. */
async function funcionario(codigo, t = null) {
	const [v] = await b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome, IFNULL(CPF, '') cpf, IFNULL(REMUNERACAO1, 0) salario,
			IF(IFNULL(ATIVO, 'S') = 'N', 'N', 'S') ativo
		FROM ${b.PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: n(codigo) }, t);
	if (!v) throw new ErroHolerite(404, `Funcionário ${n(codigo)} não encontrado.`);
	const fornecedores = await fornecedoresPorCpf([v.cpf], t);
	return {
		codigo: n(v.codigo), nome: texto(v.nome), cpf: texto(v.cpf), cpf_valido: cpfValido(v.cpf), salario: n(v.salario), ativo: v.ativo,
		fornecedor: fornecedores.get(digitos(v.cpf)) || null,
	};
}

/** Vencimentos/descontos usados no cadastro: Map código → { tipo, descricao }. */
async function eventos(codigos, t = null) {
	const lista = [...new Set((codigos || []).map(n).filter((c) => c > 0))];
	const mapa = new Map();
	if (!lista.length) return mapa;
	const linhas = await b.consultar(`SELECT CODIGO codigo, IFNULL(DESCRICAO, '') descricao, IF(VENC_DESC = 'D', 'D', 'V') tipo
		FROM ${b.FIN()}.cad_venc_desc WHERE CODIGO IN (:lista)`, { lista }, t);
	for (const l of linhas) mapa.set(n(l.codigo), { tipo: l.tipo, descricao: texto(l.descricao) });
	return mapa;
}

/**
 * IRRF da base na competência (btnCalcularIRClick do desktop): a tabela vigente no ano inteiro da competência
 * (principal.tabela_irpf) e as faixas dela. Sem tabela: valor 0 e aviso.
 */
async function irrf(comp, base) {
	const c = competencia(comp);
	if (!c) throw new ErroHolerite(422, 'Informe uma competência válida (mês/ano) para calcular o IRRF.');
	const valor = regras.numero(base);
	if (Number.isNaN(valor) || valor <= 0) throw new ErroHolerite(422, 'Informe a base do IRRF para calcular.');
	const ano = c.slice(3);
	const [tabela] = await b.consultar(`SELECT ID_TABELA codigo FROM ${b.PRI()}.tabela_irpf
		WHERE DATA_VIGENCIA_INICIAL <= :inicio AND DATA_VIGENCIA_FINAL >= :fim ORDER BY DATA_VIGENCIA_INICIAL DESC, ID_TABELA DESC LIMIT 1`,
	{ inicio: `${ano}-01-01`, fim: `${ano}-12-31` });
	if (!tabela) {
		return { tabela: 0, faixa: 0, aliquota: 0, deducao: 0, valor: 0, aviso: `Não há tabela do IRRF vigente em todo o ano de ${ano}. Cadastre-a em Imobiliária > Tabelas do IRPF ou informe o valor à mão.` };
	}
	const faixas = await b.consultar(`SELECT FAIXA faixa, IFNULL(VALOR_INICIAL, 0) valor_inicial, IFNULL(VALOR_FINAL, 0) valor_final,
			IFNULL(ALIQUOTA, 0) aliquota, IFNULL(DEDUCAO, 0) deducao
		FROM ${b.PRI()}.tabela_irpf_faixas WHERE LIG_ID_TABELA = :tabela ORDER BY FAIXA`, { tabela: tabela.codigo });
	return { tabela: n(tabela.codigo), ...calcularIrrf(b.r2(valor), faixas), aviso: '' };
}

/**
 * Holerites da competência sem pagamento gerado, para o pagamento em lote (btnFiltrarClick do desktop), com o
 * fornecedor de cada funcionário pelo CPF. Com projeto, só os colaboradores interessados no projeto.
 */
async function lote({ competencia: compPedida, projeto } = {}) {
	await estrutura();
	const comp = competencia(compPedida);
	if (!comp) throw new ErroHolerite(422, 'Informe a competência (mês/ano) do lote.');
	const repl = { comp };
	let filtroProjeto = '';
	if (n(projeto) > 0) {
		repl.projeto = n(projeto);
		// EXISTS: no desktop o JOIN repetia o holerite quando o colaborador estava mais de uma vez no projeto
		filtroProjeto = `AND EXISTS (SELECT 1 FROM ${b.PUB()}.projeto_interessado pi WHERE pi.LIG_ID_COLABORADOR = h.LIG_ID_FUNC AND pi.LIG_ID_PROJETO = :projeto)`;
	}
	const linhas = await b.consultar(`SELECT h.CODIGO codigo, h.LIG_ID_FUNC funcionario, IFNULL(v.NOME, '') funcionario_nome, IFNULL(v.CPF, '') cpf,
			${cat.LIQUIDO} liquido
		FROM ${b.FIN()}.holerites h LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = h.LIG_ID_FUNC
		WHERE h.COMPETENCIA = :comp AND h.LIG_ID_PAGAR <= 0 ${filtroProjeto}
		ORDER BY v.NOME, h.CODIGO`, repl);
	const fornecedores = await fornecedoresPorCpf(linhas.map((l) => l.cpf));
	const holerites = linhas.map((l) => {
		const fornecedor = fornecedores.get(digitos(l.cpf)) || null;
		const liquido = b.r2(l.liquido);
		let motivo = '';
		if (!fornecedor) motivo = 'Funcionário sem cadastro de fornecedor com o mesmo CPF.';
		else if (liquido <= 0) motivo = 'Sem valor líquido a pagar.';
		return {
			numero: n(l.codigo), funcionario: n(l.funcionario), funcionario_nome: texto(l.funcionario_nome), cpf: texto(l.cpf),
			liquido, fornecedor, pode_gerar: !motivo, motivo,
		};
	});
	const aptos = holerites.filter((h) => h.pode_gerar);
	return {
		competencia: comp, holerites,
		total: b.r2(holerites.reduce((s, h) => s + h.liquido, 0)),
		total_aptos: b.r2(aptos.reduce((s, h) => s + h.liquido, 0)),
		aptos: aptos.length,
	};
}

/** Holerites gerados pela mesma importação de planilha (identificada pela observação). */
async function daImportacao(observacao, t = null, { travar = false } = {}) {
	return b.consultar(`SELECT h.CODIGO codigo, h.LIG_ID_PAGAR titulo, h.LIG_ID_FUNC funcionario, IFNULL(v.NOME, '') funcionario_nome
		FROM ${b.FIN()}.holerites h LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = h.LIG_ID_FUNC
		WHERE h.OBSERVACAO = :observacao ORDER BY h.CODIGO${travar ? ' FOR UPDATE' : ''}`, { observacao }, t);
}

/** Empresas liberadas, séries por empresa e tipos de pagamento ativos, para o formulário do pagamento. */
async function opcoesPagamento(filiaisPermitidas) {
	const filtro = filiaisPermitidas === null ? '' : filiaisPermitidas.length ? `AND FILIAL IN (${filiaisPermitidas.map(n).join(',')})` : 'AND 1 = 0';
	const [empresas, series, tipos] = await Promise.all([
		b.consultar(`SELECT FILIAL codigo, IFNULL(RAZAO_SOCIAL, '') nome FROM ${b.PRI()}.empresas WHERE 1 = 1 ${filtro} ORDER BY FILIAL`),
		b.consultar(`SELECT CODIGO codigo, FILIAL empresa, IFNULL(NOME, '') nome FROM ${b.PRI()}.series WHERE 1 = 1 ${filtro} ORDER BY FILIAL, NOME`),
		b.consultar(`SELECT CODIGO codigo, IFNULL(NOME, '') nome FROM ${b.FIN()}.tip_rece WHERE IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME`),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: n(e.codigo), nome: texto(e.nome) })),
		series: series.map((s) => ({ codigo: n(s.codigo), empresa: n(s.empresa), nome: texto(s.nome) })),
		tipos_pagamento: tipos.map((x) => ({ codigo: n(x.codigo), nome: texto(x.nome) })),
	};
}

module.exports = {
	LIMITE_EXPORTACAO, estrutura, condicaoTexto, condicoes, ordenacao, formatar, listar, itensDe, ler, lerOuFalhar,
	fornecedoresPorCpf, funcionario, eventos, irrf, lote, daImportacao, opcoesPagamento,
};
