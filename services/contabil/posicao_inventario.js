const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { TIPOS: TIPOS_PRODUTO } = require('../../utils/produto_tipos');
const custo = require('./inventario_custo');
const { ErroInventario, lerData, dataBr, somarData } = require('./inventario');
const competenciaFiltros = require('../../controllers/contabil/competencia_filtros');

/*
 * Contábil e Escrita > Relatórios gerenciais > Posição do estoque inventariado (SAX desktop: CONTABIL/RelPosicaoInvent.pas,
 * com as correções do commit 23e3fe89d): saldo de cada produto numa data, a partir do último inventário encerrado da
 * empresa. Só leitura.
 *
 * Cálculo (como o desktop):
 *   - inventário base: o último ENCERRADO da empresa com data final anterior à data pedida (o desktop antes aceitava
 *     também o inventário com erro na geração); sem ele, todos os movimentos até a data;
 *   - saldo = quantidade do produto no inventário + entradas − saídas das notas da empresa de (data final do
 *     inventário + 1) até a data: itens de nota (TIPO F) não cancelados, série que gera estoque, CFOP marcado para o
 *     inventário em regras_cfop (o mesmo filtro da geração do inventário, services/contabil/inventario_custo.js);
 *   - na unidade escolhida: padrão de entrada, padrão de saída ou todas as unidades do produto (uma linha por
 *     unidade), dividindo a quantidade (gravada na unidade base) pelo fator de quantidade da unidade (fator 0 vale 1);
 *   - produtos dos tipos marcados (ou só o produto escolhido); situação "Negativo" (< 0) ou "Positivo" (>= 0); o
 *     saldo zero só entra com "Exibir estoque zerado". O saldo é arredondado nas casas decimais da quantidade da
 *     empresa (DECIMAL_PROD_QTDE) antes de comparar, para "zerado" valer o que o relatório mostra.
 * A tabela de trabalho produto_saldoant do desktop não é usada: o cálculo é uma consulta só.
 */

const UNIDADES = { entrada: 'Padrão de entrada', saida: 'Padrão de saída', todas: 'Todas as unidades' };
const SITUACOES = { todas: 'Todas', negativo: 'Negativo', positivo: 'Positivo' };
const ORDENS = {
	descricao: ['x.descricao', 'x.produto', 'x.fator_qtde'],
	codigo: ['x.produto', 'x.fator_qtde'],
	saldo: ['x.saldo', 'x.descricao', 'x.produto'],
};
// Sem inventário base: todos os movimentos até a data (o desktop usava a data zero, 30/12/1899)
const INICIO_SEM_INVENTARIO = '1899-12-30';
const MAX_PAGINA = 1000;

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const inteiro = (valor) => (/^\s*\d+\s*$/.test(String(valor ?? '')) ? parseInt(valor, 10) : NaN);
const texto = (v) => String(v ?? '').trim();
const n = (v) => Number(v) || 0;
const casas = (v) => (v === null || v === undefined || v === '' ? 2 : Math.max(0, Math.min(7, Number(v) || 0)));

/** Lê e valida os filtros; lança ErroInventario('invalido') com a lista completa. */
async function lerFiltros(req, q) {
	const problemas = [];
	const filial = inteiro(q.filial);
	let empresa = null;
	if (!(filial > 0)) problemas.push('Escolha a empresa.');
	else {
		[empresa] = await consultar(`SELECT e.FILIAL filial, ${competenciaFiltros.SQL.EMPRESA} nome, TRIM(e.RAZAO_SOCIAL) razao_social,
			e.DECIMAL_PROD_QTDE casas FROM empresas e WHERE e.FILIAL = :filial`, { filial });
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
	const unidade = UNIDADES[q.unidade] ? q.unidade : 'entrada';
	const situacao = SITUACOES[q.situacao] ? q.situacao : 'todas';
	if (problemas.length) throw new ErroInventario('invalido', problemas.join(' '), { erros: problemas });
	return {
		filial, data, produto, tipos, unidade, situacao, zerados: String(q.zerados || '').toUpperCase() === 'S', texto: texto(q.texto),
		empresa: { filial: Number(empresa.filial), nome: empresa.nome ? String(empresa.nome).trim() : '', razao_social: empresa.razao_social || '' },
		casas: casas(empresa.casas),
	};
}

/** Último inventário encerrado da empresa com data final anterior à data; null se não houver. */
async function inventarioBase(filial, data) {
	const [i] = await consultar(`SELECT ID id, CODIGO codigo, ${competenciaFiltros.dataSql('DATA_FINAL')} data_final FROM inventarios
		WHERE FILIAL = :filial AND SITUACAO = 'E' AND CODIGO > 0 AND DATA_FINAL < :data ORDER BY DATA_FINAL DESC, ID DESC LIMIT 1`, { filial, data });
	return i ? { id: Number(i.id), codigo: Number(i.codigo), data_final: i.data_final } : null;
}

/** Busca rápida da tela: código do produto ou palavras na descrição, nº do fabricante ou referência. */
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

/**
 * Consulta completa (sem paginação) com as linhas do relatório: SELECT ... FROM (produtos × unidades com o saldo) x
 * WHERE situação/zerados. Devolve { sql, repl } para a contagem e a página.
 */
async function montarConsulta(f, base) {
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
	const unidade = {
		entrada: `JOIN ${pub}.unid_prod UP ON UP.PRODUTO = P.CODIGO AND UP.PADR_ENT = 'S'`,
		saida: `JOIN ${pub}.unid_prod UP ON UP.PRODUTO = P.CODIGO AND UP.PADR_SAI = 'S'`,
		todas: `LEFT JOIN ${pub}.unid_prod UP ON UP.PRODUTO = P.CODIGO`,
	}[f.unidade];
	const fator = 'COALESCE(NULLIF(UP.FATOR_QTDE, 0), 1)';
	const where = ['P.CODIGO > 0', doProduto];
	const busca = condicaoBusca(f.texto);
	if (busca) {
		where.push(busca.sql);
		Object.assign(repl, busca.repl);
	}
	const filtrosSaldo = [];
	if (f.situacao === 'negativo') filtrosSaldo.push('x.saldo < 0');
	if (f.situacao === 'positivo') filtrosSaldo.push('x.saldo >= 0');
	if (!f.zerados) filtrosSaldo.push('x.saldo <> 0');
	// Movimento das notas no período, por produto (na unidade base), com o filtro da geração do inventário
	const movimentos = `SELECT M.PRODUTO produto, SUM(IF(T.ENT_SAI = 'E', M.QUANTIDADE, -M.QUANTIDADE)) quantidade
		FROM mvto_produtos M ${custo.JUNCOES}
		LEFT JOIN ${pub}.cad_prod P ON P.CODIGO = M.PRODUTO
		WHERE ${custo.filtroNotas({ E: cfops.E, S: cfops.S })} AND M.TIPO = 'F' AND ${f.produto ? 'M.PRODUTO = :produto' : 'P.TIPO IN (:tipos)'}
		GROUP BY M.PRODUTO`;
	const linhas = `SELECT P.CODIGO produto, TRIM(P.NUM_FABRICANTE) num_fabricante, TRIM(P.NUM_ORIGINAL) num_original,
			TRIM(P.DESCRICAO) descricao, P.TIPO tipo, TRIM(UP.SIGLA) unidade, ${fator} fator_qtde,
			COALESCE(it.QUANTIDADE, 0) / ${fator} qtde_inventario,
			COALESCE(mv.quantidade, 0) / ${fator} movimento,
			ROUND((COALESCE(it.QUANTIDADE, 0) + COALESCE(mv.quantidade, 0)) / ${fator}, :casas) saldo
		FROM ${pub}.cad_prod P
		${unidade}
		LEFT JOIN itens_inventario it ON it.PRODUTO = P.CODIGO AND it.FILIAL = :filial AND it.INVENTARIO = :anterior
		LEFT JOIN (${movimentos}) mv ON mv.produto = P.CODIGO
		WHERE ${where.join(' AND ')}`;
	return { sql: `FROM (${linhas}) x${filtrosSaldo.length ? ` WHERE ${filtrosSaldo.join(' AND ')}` : ''}`, repl, inicio };
}

/**
 * GET /contabil_posicao_inventario — linhas do relatório (produto, códigos, descrição, unidade, quantidade no
 * inventário, movimento do período e saldo), paginadas, com o total, o inventário base e o período.
 * limit=0 devolve todas (exportação).
 */
async function consultarPosicao(req, q = {}) {
	const f = await lerFiltros(req, q);
	const base = await inventarioBase(f.filial, f.data);
	const consulta = await montarConsulta(f, base);
	const [t] = await consultar(`SELECT COUNT(*) total, COALESCE(SUM(x.saldo < 0), 0) negativos ${consulta.sql}`, consulta.repl);
	const cabecalho = {
		total: Number(t && t.total) || 0,
		negativos: Number(t && t.negativos) || 0,
		empresa: f.empresa,
		casas: f.casas,
		inventario: base,
		periodo: { inicio: base ? consulta.inicio : null, fim: f.data },
		periodo_texto: base ? `${dataBr(consulta.inicio)} até ${dataBr(f.data)}` : `até ${dataBr(f.data)} (sem inventário encerrado anterior)`,
		unidade: f.unidade,
		unidade_nome: UNIDADES[f.unidade],
		situacao: f.situacao,
		situacao_nome: SITUACOES[f.situacao],
		zerados: f.zerados,
	};
	if (String(q.somente_total) === '1') return cabecalho;

	const limite = q.limit === undefined ? 100 : Math.min(Math.max(parseInt(q.limit, 10) || 0, 0), MAX_PAGINA);
	const todas = String(q.limit) === '0';
	const pagina = todas ? '' : ` LIMIT ${limite || 100} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
	const linhas = await consultar(`SELECT x.* ${consulta.sql} ORDER BY ${ordenacao(q.ordem)}${pagina}`, consulta.repl);
	return {
		...cabecalho,
		data: linhas.map((l) => ({
			produto: Number(l.produto),
			num_fabricante: l.num_fabricante || '',
			num_original: l.num_original || '',
			descricao: l.descricao || '',
			tipo: Number(l.tipo),
			tipo_nome: TIPOS_PRODUTO[Number(l.tipo)] || '',
			unidade: l.unidade || '',
			fator_qtde: n(l.fator_qtde),
			qtde_inventario: n(l.qtde_inventario),
			movimento: n(l.movimento),
			saldo: n(l.saldo),
		})),
	};
}

/** GET /contabil_posicao_inventario/opcoes — empresas liberadas (com as casas), tipos de produto, unidades e situações. */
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

module.exports = { UNIDADES, SITUACOES, lerFiltros, inventarioBase, condicaoBusca, ordenacao, montarConsulta, consultarPosicao, opcoes, INICIO_SEM_INVENTARIO };
