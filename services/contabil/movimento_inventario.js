const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { TIPOS: TIPOS_PRODUTO } = require('../../utils/produto_tipos');
const custo = require('./inventario_custo');
const { ErroInventario, lerData, dataBr, somarData } = require('./inventario');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil e Escrita > Relatórios gerenciais > Movimentação de produtos do inventário (SAX desktop:
 * CONTABIL/RelMov_Inventario.pas): para cada produto, a quantidade do último inventário encerrado da empresa antes da
 * data, as notas fiscais do período que contam para o inventário e o saldo. Só leitura.
 *
 * Cálculo (como o desktop):
 *   - inventário base: o último ENCERRADO da empresa com data final anterior à data pedida (o desktop aceitava também o
 *     inventário com erro na geração; a Posição do estoque inventariado do SAX Web segue a mesma regra deste); sem ele,
 *     todas as notas até a data;
 *   - notas: itens de nota (TIPO F) não cancelados, série que gera estoque, CFOP marcado para o inventário em
 *     regras_cfop, data de entrada/saída de (data final do inventário + 1) até a data — o mesmo filtro da geração do
 *     inventário (services/contabil/inventario_custo.js);
 *   - quantidades na unidade escolhida (padrão de entrada ou de saída), dividindo a quantidade gravada (unidade base)
 *     pelo fator da unidade (fator 0 vale 1); produto sem a unidade fica na unidade base;
 *   - custo fiscal de cada nota: o gravado na geração do inventário ou no "Corrigir custos" (mvto_custo_inventario);
 *     o desktop recalculava e descartava o valor quando não havia ("Gerar custos" não entra no SAX Web).
 * Produtos sem quantidade no inventário e sem nota no período ficam fora, salvo com "Exibir sem movimento" (o desktop
 * listava o cadastro inteiro).
 */

const UNIDADES = { entrada: 'Padrão de entrada', saida: 'Padrão de saída' };
const SITUACOES = { todas: 'Todas', negativo: 'Negativo', positivo: 'Positivo' };
const ORDENS = {
	descricao: ['x.descricao', 'x.produto'],
	codigo: ['x.produto'],
	saldo: ['x.saldo', 'x.descricao', 'x.produto'],
};
// Sem inventário base: todas as notas até a data (o desktop usava a data zero, 30/12/1899)
const INICIO_SEM_INVENTARIO = '1899-12-30';
const MAX_PAGINA = 1000;
const MAX_NOTAS_PRODUTO = 5000;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;
const casas = (v) => (v === null || v === undefined || v === '' ? 2 : Math.max(0, Math.min(7, Number(v) || 0)));
const arredondar = (v, c) => Number((Math.round((n(v) + Number.EPSILON) * 10 ** c) / 10 ** c).toFixed(c));

/** Lê e valida os filtros; lança ErroInventario('invalido') com a lista completa. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial);
	let empresa = null;
	if (!(filial > 0)) problemas.push('Escolha a empresa.');
	else {
		[empresa] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, e.DECIMAL_PROD_QTDE casas
			FROM empresas e WHERE e.FILIAL = :filial`, { filial });
		if (!empresa) problemas.push(`A empresa ${filial} não existe.`);
		else if (!(await filiais.liberada(req, filial))) problemas.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	}
	const data = lerData(q.data);
	if (!data) problemas.push('Informe a data (movimentos até).');
	else if (data > hoje()) problemas.push('A data não pode ser posterior à data de hoje.');
	const produto = inteiro(q.produto) > 0 ? inteiro(q.produto) : 0;
	const pedidos = Array.isArray(q.tipos) ? q.tipos : String(q.tipos ?? '').split(',');
	const tipos = [...new Set(pedidos.map((t) => inteiro(t)).filter((t) => TIPOS_PRODUTO[t] !== undefined))];
	if (!produto && !tipos.length) problemas.push('Marque ao menos um tipo de produto (ou escolha o produto).');
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });
	return {
		filial, data, produto, tipos,
		unidade: UNIDADES[q.unidade] ? q.unidade : 'entrada',
		situacao: SITUACOES[q.situacao] ? q.situacao : 'todas',
		sem_movimento: String(q.sem_movimento || '').toUpperCase() === 'S',
		texto: texto(q.texto),
		empresa: { filial: Number(empresa.filial), nome: empresa.nome ? String(empresa.nome).trim() : '' },
		casas: casas(empresa.casas),
	};
}

/** Último inventário encerrado da empresa com data final anterior à data; null se não houver. */
async function inventarioBase(filial, data) {
	const [i] = await consultar(`SELECT ID id, CODIGO codigo, ${competenciaFiltros.dataSql('DATA_FINAL')} data_final FROM inventarios
		WHERE FILIAL = :filial AND SITUACAO = 'E' AND CODIGO > 0 AND DATA_FINAL < :data ORDER BY DATA_FINAL DESC, ID DESC LIMIT 1`, { filial, data });
	return i ? { id: Number(i.id), codigo: Number(i.codigo), data_final: i.data_final } : null;
}

/** Busca rápida da tela: código do produto ou palavras na descrição, código de barras ou referência. */
function condicaoBusca(valor) {
	const t = texto(valor);
	if (!t) return null;
	const repl = {};
	const partes = t.split(/\s+/).filter(Boolean).slice(0, 8).map((p, i) => {
		repl[`busca_${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		return `(P.DESCRICAO LIKE :busca_${i} OR P.NUM_FABRICANTE LIKE :busca_${i} OR P.NUM_ORIGINAL LIKE :busca_${i})`;
	});
	let sql = `(${partes.join(' AND ')})`;
	if (/^\d{1,10}$/.test(t)) {
		sql = `(P.CODIGO = :busca_codigo OR ${sql})`;
		repl.busca_codigo = Number(t);
	}
	return { sql, repl };
}

function ordenacao(ordemPedida) {
	let campo = 'descricao';
	let direcao = 'ASC';
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		if (pedida && ORDENS[pedida.campo]) {
			campo = pedida.campo;
			direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		}
	} catch (e) {
		if (ORDENS[ordemPedida]) campo = ordemPedida;
	}
	return ORDENS[campo].map((c, i) => `${c} ${i === 0 ? direcao : 'ASC'}`).join(', ');
}

/** Período, CFOPs e trechos comuns às consultas (produtos e notas). */
async function contexto(f, base) {
	const pub = bancoEmpresa.banco('publico');
	const cfops = await custo.cfopsDoInventario();
	const inicio = base ? somarData(base.data_final, { dias: 1 }) : INICIO_SEM_INVENTARIO;
	const repl = {
		filial: f.filial, inicio, fim: f.data, anterior: base ? base.codigo : 0, casas: f.casas,
		cfops_e: cfops.E.length ? cfops.E : [''], cfops_s: cfops.S.length ? cfops.S : [''],
	};
	const doProduto = f.produto ? 'P.CODIGO = :produto' : 'P.TIPO IN (:tipos)';
	if (f.produto) repl.produto = f.produto;
	else repl.tipos = f.tipos;
	const where = ['P.CODIGO > 0', doProduto];
	const busca = condicaoBusca(f.texto);
	if (busca) {
		where.push(busca.sql);
		Object.assign(repl, busca.repl);
	}
	const unidade = `LEFT JOIN ${pub}.unid_prod UP ON UP.PRODUTO = P.CODIGO AND UP.${f.unidade === 'saida' ? 'PADR_SAI' : 'PADR_ENT'} = 'S'`;
	return { pub, cfops, inicio, repl, where, unidade, fator: 'COALESCE(NULLIF(UP.FATOR_QTDE, 0), 1)' };
}

/** Consulta dos produtos (sem paginação): FROM (produto, inventário, entradas, saídas, saldo) x WHERE situação. */
function consultaProdutos(f, c) {
	const filtros = [];
	if (f.situacao === 'negativo') filtros.push('x.saldo < 0');
	if (f.situacao === 'positivo') filtros.push('x.saldo >= 0');
	if (!f.sem_movimento) filtros.push('(x.qtde_inventario <> 0 OR x.notas > 0)');
	const movimentos = `SELECT M.PRODUTO produto, COUNT(*) notas,
			SUM(IF(T.ENT_SAI = 'E', M.QUANTIDADE, 0)) entradas, SUM(IF(T.ENT_SAI = 'S', M.QUANTIDADE, 0)) saidas
		FROM mvto_produtos M ${custo.JUNCOES}
		LEFT JOIN ${c.pub}.cad_prod P ON P.CODIGO = M.PRODUTO
		WHERE ${custo.filtroNotas(c.cfops)} AND M.TIPO = 'F' AND ${f.produto ? 'M.PRODUTO = :produto' : 'P.TIPO IN (:tipos)'}
		GROUP BY M.PRODUTO`;
	const linhas = `SELECT P.CODIGO produto, TRIM(P.NUM_FABRICANTE) num_fabricante, TRIM(P.NUM_ORIGINAL) num_original,
			TRIM(P.DESCRICAO) descricao, P.TIPO tipo, TRIM(UP.SIGLA) unidade, ${c.fator} fator_qtde,
			COALESCE(it.QUANTIDADE, 0) / ${c.fator} qtde_inventario, COALESCE(it.CUSTO_DIGIT, 0) * ${c.fator} custo_inventario,
			COALESCE(mv.notas, 0) notas, COALESCE(mv.entradas, 0) / ${c.fator} entradas, COALESCE(mv.saidas, 0) / ${c.fator} saidas,
			ROUND((COALESCE(it.QUANTIDADE, 0) + COALESCE(mv.entradas, 0) - COALESCE(mv.saidas, 0)) / ${c.fator}, :casas) saldo
		FROM ${c.pub}.cad_prod P
		${c.unidade}
		LEFT JOIN itens_inventario it ON it.PRODUTO = P.CODIGO AND it.FILIAL = :filial AND it.INVENTARIO = :anterior
		LEFT JOIN (${movimentos}) mv ON mv.produto = P.CODIGO
		WHERE ${c.where.join(' AND ')}`;
	return `FROM (${linhas}) x${filtros.length ? ` WHERE ${filtros.join(' AND ')}` : ''}`;
}

/**
 * Notas do período dos produtos (todos os do filtro, ou só `produtos`), na ordem do desktop (produto, data, hora).
 * Quantidade com sinal (saída negativa) na unidade escolhida.
 */
async function notasDosProdutos(f, c, produtos) {
	const repl = { ...c.repl };
	const where = [custo.filtroNotas(c.cfops), "M.TIPO = 'F'", ...c.where];
	if (produtos) {
		where.push('M.PRODUTO IN (:produtos_notas)');
		repl.produtos_notas = produtos.length ? produtos : [0];
	}
	const linhas = await consultar(`SELECT M.PRODUTO produto, M.CHAVE_MVTO chave, M.ITEM item, ${competenciaFiltros.dataSql('N.DATA_SAIDA_ENTRADA')} data,
			N.NUMERO_NF numero_nf, TRIM(S.NOME) serie, N.TRANSACAO transacao, TRIM(T.NOME) transacao_nome, T.ENT_SAI ent_sai,
			TRIM(IF(N.CLI_FOR = 'C', C.NOME, IF(F.NOME_FANTASIA <> '', F.NOME_FANTASIA, F.RAZAO_SOCIAL))) cli_for, N.CLI_FOR tipo_cli_for,
			TRIM(M.CFOP) cfop, M.SETOR setor, TRIM(ST.NOME) setor_nome, TRIM(V.APELIDO) responsavel,
			IF(T.ENT_SAI = 'S', -1, 1) * M.QUANTIDADE / ${c.fator} quantidade,
			(SELECT MC.CUSTO_FISCAL FROM mvto_custo_inventario MC WHERE MC.CHAVE_MVTO = M.CHAVE_MVTO AND MC.PRODUTO = M.PRODUTO
				AND MC.ITEM = M.ITEM AND MC.FILIAL = N.FILIAL ORDER BY MC.ID_MOV DESC LIMIT 1) * ${c.fator} custo_fiscal
		FROM mvto_produtos M ${custo.JUNCOES}
		LEFT JOIN ${c.pub}.cad_prod P ON P.CODIGO = M.PRODUTO
		${c.unidade}
		LEFT JOIN ${c.pub}.cad_clie C ON C.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR = 'C'
		LEFT JOIN ${c.pub}.cad_forn F ON F.CODIGO = N.CODIGO_CLI_FOR AND N.CLI_FOR <> 'C'
		LEFT JOIN setores ST ON ST.CODIGO = M.SETOR
		LEFT JOIN ${c.pub}.cad_vend V ON V.CODIGO = N.VEND1
		WHERE ${where.join(' AND ')}
		ORDER BY M.PRODUTO, N.DATA_SAIDA_ENTRADA, M.DATA_MVTO, M.HORA_MVTO, M.CHAVE_MVTO, M.ITEM`, repl);
	const porProduto = new Map();
	for (const l of linhas) {
		const codigo = Number(l.produto);
		if (!porProduto.has(codigo)) porProduto.set(codigo, []);
		porProduto.get(codigo).push({
			chave: Number(l.chave),
			item: Number(l.item),
			data: l.data,
			numero_nf: Number(l.numero_nf) || 0,
			serie: l.serie || '',
			transacao: Number(l.transacao) || 0,
			transacao_nome: l.transacao_nome || '',
			ent_sai: l.ent_sai || '',
			cli_for: l.cli_for || '',
			tipo_cli_for: l.tipo_cli_for === 'C' ? 'cliente' : 'fornecedor',
			cfop: String(l.cfop || '').replace(/\D/g, ''),
			setor: Number(l.setor) || 0,
			setor_nome: l.setor_nome || '',
			responsavel: l.responsavel || '',
			quantidade: n(l.quantidade),
			custo_fiscal: l.custo_fiscal === null || l.custo_fiscal === undefined ? null : n(l.custo_fiscal),
		});
	}
	return porProduto;
}

/** Acrescenta o saldo acumulado nota a nota, a partir da quantidade do inventário. */
function comSaldo(inicial, notas, c) {
	let saldo = n(inicial);
	return notas.map((nota) => {
		saldo += nota.quantidade;
		return { ...nota, saldo: arredondar(saldo, c) };
	});
}

function linhaProduto(l) {
	return {
		produto: Number(l.produto),
		num_fabricante: l.num_fabricante || '',
		num_original: l.num_original || '',
		descricao: l.descricao || '',
		tipo: Number(l.tipo),
		tipo_nome: TIPOS_PRODUTO[Number(l.tipo)] || '',
		unidade: l.unidade || '',
		fator_qtde: n(l.fator_qtde),
		qtde_inventario: n(l.qtde_inventario),
		custo_inventario: n(l.custo_inventario),
		notas: Number(l.notas) || 0,
		entradas: n(l.entradas),
		saidas: n(l.saidas),
		saldo: n(l.saldo),
	};
}

function cabecalhoDe(f, base, c, total) {
	return {
		total: Number(total && total.total) || 0,
		negativos: Number(total && total.negativos) || 0,
		empresa: f.empresa,
		casas: f.casas,
		inventario: base,
		periodo: { inicio: base ? c.inicio : null, fim: f.data },
		periodo_texto: base ? `${dataBr(c.inicio)} até ${dataBr(f.data)}` : `até ${dataBr(f.data)} (sem inventário encerrado anterior)`,
		unidade: f.unidade,
		unidade_nome: UNIDADES[f.unidade],
		situacao: f.situacao,
		situacao_nome: SITUACOES[f.situacao],
		sem_movimento: f.sem_movimento,
	};
}

/**
 * GET /contabil_movimento_inventario — um registro por produto (quantidade no inventário base, entradas, saídas, nº de
 * notas e saldo), paginado, com o total, o inventário base e o período. limit=0 devolve todos (exportação) e
 * com_notas=1 acrescenta as notas de cada produto com o saldo acumulado (relatório completo).
 */
async function consultarMovimentacao(req, q = {}) {
	const f = await lerFiltros(req, q);
	const base = await inventarioBase(f.filial, f.data);
	const c = await contexto(f, base);
	const sql = consultaProdutos(f, c);
	const [t] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(x.saldo < 0), 0) negativos ${sql}`, c.repl);
	const cabecalho = cabecalhoDe(f, base, c, t);
	if (String(q.somente_total) === '1') return cabecalho;

	const todas = String(q.limit) === '0';
	const limite = Math.min(Math.max(parseInt(q.limit, 10) || 100, 1), MAX_PAGINA);
	const pagina = todas ? '' : ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
	const linhas = (await consultar(`SELECT x.* ${sql} ORDER BY ${ordenacao(q.ordem)}${pagina}`, c.repl)).map(linhaProduto);
	if (String(q.com_notas) === '1' && linhas.length) {
		// Relatório completo: uma consulta das notas de todos os produtos do filtro (sem paginação) ou só os da página
		const notas = await notasDosProdutos(f, c, todas ? null : linhas.map((l) => l.produto));
		for (const l of linhas) l.movimentos = comSaldo(l.qtde_inventario, notas.get(l.produto) || [], f.casas);
	}
	return { ...cabecalho, data: linhas };
}

/** GET /contabil_movimento_inventario/notas?produto= — as notas de um produto no período, com o saldo acumulado. */
async function notasDoProduto(req, q = {}) {
	const produto = inteiro(q.produto);
	if (!(produto > 0)) throw new ErroInventario('invalido', 'Informe o produto.', { erros: ['Informe o produto.'] });
	const f = await lerFiltros(req, { ...q, produto, tipos: '' });
	const base = await inventarioBase(f.filial, f.data);
	const c = await contexto({ ...f, texto: '' }, base);
	const [linha] = await consultar(`SELECT x.* ${consultaProdutos({ ...f, situacao: 'todas', sem_movimento: true, texto: '' }, c)}`, c.repl);
	if (!linha) throw new ErroInventario('nao_encontrado', `O produto ${produto} não existe.`);
	const notas = (await notasDosProdutos({ ...f, texto: '' }, c, [produto])).get(produto) || [];
	return {
		...cabecalhoDe(f, base, c, { total: 1, negativos: n(linha.saldo) < 0 ? 1 : 0 }),
		produto: linhaProduto(linha),
		movimentos: comSaldo(linha.qtde_inventario, notas.slice(0, MAX_NOTAS_PRODUTO), f.casas),
		movimentos_total: notas.length,
		movimentos_limite: MAX_NOTAS_PRODUTO,
	};
}

/** GET /contabil_movimento_inventario/opcoes — empresas liberadas, tipos de produto, unidades e situações. */
async function opcoes(req) {
	const cond = await filiais.condicao(req, 'e.FILIAL');
	const empresas = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, e.DECIMAL_PROD_QTDE casas
		FROM empresas e WHERE e.FILIAL > 0 ${cond} ORDER BY e.FILIAL`, {});
	return {
		empresas: empresas.map((e) => {
			const nome = e.nome ? String(e.nome).trim() : '';
			return { filial: Number(e.filial), nome, valor: Number(e.filial), texto: `${e.filial}${nome ? ` - ${nome}` : ''}`, casas: casas(e.casas) };
		}),
		filial_inicial: empresas.length ? Number(empresas[0].filial) : 0,
		tipos_produto: Object.entries(TIPOS_PRODUTO).map(([codigo, nome]) => ({ codigo: Number(codigo), nome })),
		unidades: Object.entries(UNIDADES).map(([valor, t]) => ({ valor, texto: t })),
		situacoes: Object.entries(SITUACOES).map(([valor, t]) => ({ valor, texto: t })),
		hoje: hoje(),
	};
}

module.exports = {
	UNIDADES, SITUACOES, INICIO_SEM_INVENTARIO, lerFiltros, inventarioBase, condicaoBusca, ordenacao, comSaldo,
	consultarMovimentacao, notasDoProduto, opcoes,
};
