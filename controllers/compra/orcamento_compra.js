const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoqueUnidades = require('../../services/estoque/unidades');
const estoque = require('../../services/estoque/movimento');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosOrcamento = require('./orcamento_compra_filtros');
const retrabalhoVinculos = require('../../services/ppcp/retrabalho_vinculos');
const regras = require('./orcamento_compra_regras');
const rateioCompra = require('../../services/compras/orcamento_compra_rateio');
const notificacao = require('../../utils/notificacao');
const seloAvaliacao = require('../../services/compras/avaliacao_fornecedor/selo');
const vencimentos = require('../../utils/vencimento');

/*
 * Aprovação de orçamentos de compra (aplicativo). Tabelas do SAX desktop: cad_comp (cabeçalho), pro_comp
 * (itens, ORDEM = cad_comp.CODIGO), par_comp (parcelas). Contrato em docs/aprovacao_orcamentos_compra.md.
 *
 * Histórico de compras de cada produto: notas fiscais de entrada de fornecedores (cad_nf + mvto_produtos
 * tipo F, transação de entrada), pela data de emissão — a mesma base do relatório de análise usado pelo
 * cliente. Giro: compras e saídas do estoque (notas, requisições e baixas; transferências entre setores
 * ficam de fora) nos últimos 180 dias e o estoque atual.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const DIAS_GIRO = 180;
const COMPRAS_ANTERIORES = 5;

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Compra > 027 - Orçamentos
const PERMISSAO = {
	consultar: { codigo: '027.01', nome: 'Consultar' },
	novo: { codigo: '027.02', nome: 'Novo' },
	alterar: { codigo: '027.03', nome: 'Alterar' },
	aprovar: { codigo: '027.10', nome: 'Aprovar' },
	reprovar: { codigo: '027.07', nome: 'Reprovar' },
	relatorios: { codigo: '027.05', nome: 'Relatórios' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 027 - Orçamentos';

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
	});
}

const SITUACOES = {
	EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado',
	BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado',
};

const LOG = {
	tabela: 'cad_comp',
	entidade: 'Orçamento de compra',
	rotulos: { situacao: 'Situação', data_pedido: 'Data do pedido', data_aprovacao: 'Data da aprovação', aprovado_por: 'Aprovado/reprovado por', motivo: 'Motivo' },
};

const numero = (v) => Number(v) || 0;
const arred = (v, casas = 2) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const pad2 = (n) => String(n).padStart(2, '0');

function agora() {
	const d = new Date();
	return {
		data: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
		dataHora: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
		hora: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`,
	};
}

/** Dias inteiros entre duas datas 'AAAA-MM-DD'. */
function diasEntre(inicio, fim) {
	return Math.round((Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86400000);
}

const variacao = (atual, anterior) => (numero(anterior) > 0 ? arred(((numero(atual) - numero(anterior)) / numero(anterior)) * 100, 1) : null);

// Nome do fornecedor: fantasia, ou razão social quando a fantasia é só símbolos
const SQL_NOME_FORNECEDOR = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-zÀ-ú]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;

const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' ? String(v) : '');

// Ordenação da listagem do SAX Web: campo -> expressão (desempate pelo número)
const ORDENACOES = {
	codigo: 'c.CODIGO', data_cadastro: 'c.DATA_CADASTRO', data_recebimento: 'c.DATA_RECEB', fornecedor: 'fornecedor_nome',
	comprador: 'comprador_nome', total_geral: 'c.TOTAL_GERAL', situacao: 'c.SITUACAO', empresa: 'c.FILIAL', data_pedido: 'c.DATA_PEDIDO',
};

/** ORDER BY pelo campo pedido: os fixos ou uma das colunas escolhidas na grid (catálogo da tela). */
function ordenacao(param, catalogo = {}, colunas = []) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		if (campo) return `${campo} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, c.CODIGO ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'c.DATA_CADASTRO ASC, c.CODIGO ASC';
}

/**
 * GET /orcamentos_compra?situacao=EA&filial=&texto=&fornecedor=&comprador=&data_inicio=&data_fim=&ordem=&offset=&limit=
 * Lista os orçamentos com fornecedor, comprador e totais. Sem `situacao`: só os em aberto (aplicativo);
 * `situacao` aceita uma lista (EA,AI) ou "todas". Sem `ordem`, os mais antigos primeiro. `limit=-1` traz
 * todos (exportação). Tela do SAX Web: &avancado=<JSON do filtro avançado>&somente_total=1&colunas=a,b,c.
 */
module.exports.filtros = (req, res) => filtrosOrcamento.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		// tipo=orcamento|pedido: telas separadas do SAX Web (027.01 / 028.01); sem tipo, todos (aplicativo, 027.01)
		const tipo = regras.tipoPedido(req.query.tipo);
		const permissaoTipo = tipo ? regras.TIPOS[tipo].consultar : null;
		if (permissaoTipo) {
			if (!(await helper.verificarPermissao(permissaoTipo.codigo, req.userId))) return res.status(403).json({ message: regras.avisoPermissao(permissaoTipo) });
		} else if (!(await helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId))) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);

		// Só as empresas liberadas ao usuário e os fornecedores da lista do colaborador (como o desktop)
		const filtros = [`(1 = 1${await regras.visibilidade(req, 'c')})`];
		const valores = {};
		if (tipo) filtros.push(regras.TIPOS[tipo].condicao('c'));
		const pedidas = String(req.query.situacao ?? (tipo ? 'todas' : 'EA')).toUpperCase().split(',').map((s) => s.trim()).filter((s) => SITUACOES[s]);
		if (String(req.query.situacao ?? (tipo ? 'todas' : '')).toLowerCase() !== 'todas') {
			filtros.push('c.SITUACAO IN (:situacoes)');
			valores.situacoes = pedidas.length ? pedidas : ['EA'];
		}
		const filial = parseInt(req.query.filial, 10);
		if (filial > 0) { filtros.push('c.FILIAL = :filial'); valores.filial = filial; }
		const fornecedor = parseInt(req.query.fornecedor, 10);
		if (fornecedor > 0) { filtros.push('c.FORNECEDOR = :fornecedor'); valores.fornecedor = fornecedor; }
		const comprador = parseInt(req.query.comprador, 10);
		if (comprador > 0) { filtros.push('c.COMPRADOR = :comprador'); valores.comprador = comprador; }
		// aprovacao=pendente|aprovado: em aberto ainda sem aprovação (lista de aprovação do aplicativo) ou já aprovados
		const aprovacao = String(req.query.aprovacao || '').toLowerCase();
		if (aprovacao === 'pendente') filtros.push("(c.DATA_APROVACAO IS NULL OR c.DATA_APROVACAO < '1900-01-02')");
		else if (aprovacao === 'aprovado') filtros.push("c.DATA_APROVACAO >= '1900-01-02'");
		// Período: data de cadastro (orçamentos) ou data do pedido (pedidos), como no desktop
		const campoData = tipo === 'pedido' ? 'c.DATA_PEDIDO' : 'c.DATA_CADASTRO';
		if (dataValida(req.query.data_inicio)) { filtros.push(`${campoData} >= :dataInicio`); valores.dataInicio = dataValida(req.query.data_inicio); }
		if (dataValida(req.query.data_fim)) { filtros.push(`${campoData} <= :dataFim`); valores.dataFim = dataValida(req.query.data_fim); }
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			valores.texto = `%${texto}%`;
			const porCodigo = /^\d+$/.test(texto) ? ' OR c.CODIGO = :codigoTexto' : '';
			if (porCodigo) valores.codigoTexto = Number(texto);
			filtros.push(`(f.RAZAO_SOCIAL LIKE :texto OR f.NOME_FANTASIA LIKE :texto OR v.NOME LIKE :texto OR v.APELIDO LIKE :texto
			               OR c.NUMERO_PEDIDO_FORNECEDOR LIKE :texto OR c.IDENTIFICACAO_INTERNA LIKE :texto${porCodigo})`);
		}
		if (req.query.avancado) {
			try {
				const avancado = compilar(req.query.avancado, filtrosOrcamento.campos(), { permitido: await filtrosOrcamento.permitido(req) });
				if (avancado.sql) { filtros.push(avancado.sql); Object.assign(valores, avancado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const catalogoColunas = filtrosOrcamento.colunas();
		const colunas = req.query.colunas ? colunasGrid.colunasValidas(catalogoColunas, req.query.colunas) : [];
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const onde = filtros.length ? filtros.join(' AND ') : '1 = 1';
		const juncoes = `
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR`;

		const [{ total, valor_total }] = await consultar(
			`SELECT COUNT(*) AS total, COALESCE(SUM(c.TOTAL_GERAL), 0) AS valor_total FROM ${P()}_principal.cad_comp c ${juncoes} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total), valor_total: numero(valor_total) });
		const linhas = await consultar(`
			SELECT c.CODIGO AS codigo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa, c.SITUACAO AS situacao,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
			       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) AS data_recebimento,
			       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) AS data_pedido,
			       c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_GERAL AS total_geral,
			       c.FORNECEDOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome,
			       TRIM(f.RAZAO_SOCIAL) AS fornecedor_razao_social, TRIM(f.CNPJ) AS fornecedor_documento,
			       TRIM(f.CIDADE) AS fornecedor_cidade, TRIM(f.ESTADO) AS fornecedor_uf,
			       c.COMPRADOR AS comprador_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS comprador_nome,
			       NULLIF(TRIM(c.NUMERO_PEDIDO_FORNECEDOR), '') AS numero_pedido_fornecedor,
			       c.status AS status_codigo, st.DESCRICAO AS status_nome, st.COR AS status_cor, c.DESTACAR AS destacar,
			       (SELECT COUNT(*) FROM ${P()}_principal.pro_comp p WHERE p.ORDEM = c.CODIGO) AS itens
			       ${colunasGrid.selectExtra(catalogoColunas, colunas)}
			  FROM ${P()}_principal.cad_comp c ${juncoes}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.status
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, catalogoColunas, colunas)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		// Selo da avaliação de fornecedores (classe e IQF do mês mais recente; vazio com a avaliação desligada)
		const selos = await avaliacaoAtiva() ? await seloAvaliacao.dosFornecedores(linhas.map((l) => l.fornecedor_codigo)).catch(() => new Map()) : new Map();
		res.json({
			total: Number(total),
			valor_total: numero(valor_total),
			data: linhas.map((l) => ({
				...l,
				avaliacao_classe: (selos.get(Number(l.fornecedor_codigo)) || {}).classe || '',
				avaliacao_iqf: selos.has(Number(l.fornecedor_codigo)) ? selos.get(Number(l.fornecedor_codigo)).iqf : null,
				total_produtos: numero(l.total_produtos), total_geral: numero(l.total_geral), itens: Number(l.itens),
				situacao_nome: SITUACOES[l.situacao] || l.situacao,
				dias_em_aberto: l.data_cadastro > '1900-01-01' ? diasEntre(l.data_cadastro, agora().data) : null,
			})),
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro ao listar orçamentos de compra:', erro);
		res.status(500).json({ message: 'Erro ao listar os orçamentos de compra.' });
	}
};

async function permissoesDoUsuario(req) {
	return {
		aprovar: await helper.verificarPermissao(PERMISSAO.aprovar.codigo, req.userId),
		reprovar: await helper.verificarPermissao(PERMISSAO.reprovar.codigo, req.userId),
		alterar: await helper.verificarPermissao(PERMISSAO.alterar.codigo, req.userId),
	};
}

/**
 * Compras (notas de entrada de fornecedor) dos produtos, da mais recente para a mais antiga. Quantidade, unidade e
 * unitário na unidade da nota; quantidade_base/unitario_base na unidade base do produto (mvto_produtos guarda a
 * quantidade na base: QUANTIDADE = quantidade da nota × fator), para comparar com um item em outra unidade.
 */
async function comprasDosProdutos(produtos) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`
		SELECT m.PRODUTO AS produto, n.CODIGO AS nota_codigo, n.NUMERO_NF AS numero_nf, n.PEDIDO AS pedido,
		       DATE_FORMAT(IF(n.DATA_EMISSAO > '1900-01-01', n.DATA_EMISSAO, n.DATA_SAIDA_ENTRADA), '%Y-%m-%d') AS data,
		       n.CODIGO_CLI_FOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome,
		       ${estoqueUnidades.sql.colunasItem('m')}, m.VALOR_UNITARIO AS unitario_base, m.VALOR_DESCONTO AS desconto, m.TOTAL AS total
		  FROM ${P()}_principal.mvto_produtos m
		  JOIN ${P()}_principal.cad_nf n ON n.CODIGO = m.CHAVE_MVTO
		  JOIN ${P()}_principal.transacoes t ON t.CODIGO = n.TRANSACAO AND t.FILIAL = n.FILIAL
		  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = n.CODIGO_CLI_FOR
		 WHERE m.PRODUTO IN (:produtos) AND m.TIPO = 'F' AND m.CANCELADA <> 'S'
		   AND t.ENT_SAI = 'E' AND n.CLI_FOR = 'F' AND TRIM(n.SITUACAO_NFE) <> 'C'
		 ORDER BY data DESC, n.CODIGO DESC`, { produtos });
	const mapa = new Map();
	for (const l of linhas) {
		const lista = mapa.get(Number(l.produto)) || [];
		lista.push({
			nota_codigo: l.nota_codigo, numero_nf: String(l.numero_nf ?? ''), pedido: Number(l.pedido) || 0, data: l.data, fornecedor_codigo: l.fornecedor_codigo,
			fornecedor_nome: l.fornecedor_nome || '', ...estoqueUnidades.camposItem(l),
			unitario: arred(l.unitario, 4), unitario_base: arred(l.unitario_base, 7), desconto: arred(l.desconto), total: arred(l.total),
		});
		mapa.set(Number(l.produto), lista);
	}
	return mapa;
}

/** Saídas do estoque (notas, requisições e baixas) dos produtos desde a data informada. */
async function saidasDosProdutos(produtos, desde) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`
		SELECT PRODUTO AS produto, SUM(QUANTIDADE) AS quantidade, COUNT(*) AS movimentos
		  FROM ${P()}_principal.mvto_produtos
		 WHERE PRODUTO IN (:produtos) AND ENT_SAI = 'S' AND TIPO IN ('F', 'Q', 'B') AND CANCELADA <> 'S' AND DATA_MVTO >= :desde
		 GROUP BY PRODUTO`, { produtos, desde });
	return new Map(linhas.map((l) => [Number(l.produto), { quantidade: numero(l.quantidade), movimentos: Number(l.movimentos) }]));
}

async function estoqueDosProdutos(produtos) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(
		// Na unidade base: o saldo do setor fica na unidade de entrada (ESTOQUE × fator da linha = base)
		`SELECT ps.PRODUTO AS produto, SUM(${estoqueUnidades.sql.saldoBase('ps', 'ups')}) AS estoque
		   FROM ${P()}_principal.prod_setor ps LEFT JOIN ${P()}_publico.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		  WHERE ps.PRODUTO IN (:produtos) GROUP BY ps.PRODUTO`, { produtos });
	return new Map(linhas.map((l) => [Number(l.produto), numero(l.estoque)]));
}

/**
 * Compra do histórico vista na unidade do item do orçamento: unitario_item e quantidade_item, para comparar preço e
 * quantidade mesmo quando a nota foi lançada em outra unidade. Mesma sigla: os valores da nota; outra sigla: a
 * unidade base convertida pelo fator do item (itens antigos podem ter a sigla com fator 1 gravado).
 */
function naUnidadeDoItem(compra, fatorItem, siglaItem = '') {
	if (compra.quantidade_item !== undefined) return compra;
	const f = numero(fatorItem) || 1;
	const mesma = siglaItem && String(compra.unidade || '').trim().toUpperCase() === String(siglaItem).trim().toUpperCase();
	return {
		...compra,
		unitario_item: mesma ? compra.unitario : arred(numero(compra.unitario_base) * f, 4),
		quantidade_item: mesma ? compra.quantidade : estoqueUnidades.arredondar(numero(compra.quantidade_base) / f, 7),
	};
}

/**
 * Giro de compra nos últimos 180 dias, comparado com a quantidade deste pedido. Tudo na unidade do item (fatorItem):
 * as compras (naUnidadeDoItem), as saídas e o estoque (lidos na unidade base) são divididos pelo fator do item.
 */
function giroDoProduto(compras, quantidadePedido, hoje, desde, saidas, estoque, fatorItem = 1, siglaItem = '') {
	const f = numero(fatorItem) || 1;
	const periodo = compras.filter((c) => c.data >= desde).map((c) => naUnidadeDoItem(c, f, siglaItem)).map((c) => ({ ...c, quantidade: c.quantidade_item })).reverse(); // mais antiga primeiro
	const n = periodo.length;
	const intervalo = n > 1 ? Math.round(diasEntre(periodo[0].data, periodo[n - 1].data) / (n - 1)) : null;
	const ultima = compras[0] || null;
	const diasDesde = ultima ? diasEntre(ultima.data, hoje) : null;
	const media = n ? arred(periodo.reduce((s, c) => s + c.quantidade, 0) / n, 1) : null;

	// Ritmo: comparado com o intervalo médio, com 20% de tolerância
	let ritmo = null;
	if (intervalo && diasDesde !== null) {
		if (diasDesde < intervalo * 0.8) ritmo = 'mais_cedo';
		else if (diasDesde > intervalo * 1.2) ritmo = 'mais_espacado';
		else ritmo = 'normal';
	}
	return {
		dias: DIAS_GIRO,
		compras: n,
		intervalo_medio: intervalo,
		dias_desde_ultima: diasDesde,
		ritmo,
		quantidade_media: media,
		variacao_quantidade: media ? variacao(quantidadePedido, media) : null,
		quantidades: periodo.map((c) => c.quantidade),
		quantidade_comprada: arred(periodo.reduce((s, c) => s + c.quantidade, 0), 3),
		saidas: saidas ? estoqueUnidades.arredondar(saidas.quantidade / f, 7) : 0,
		estoque_atual: estoque === null || estoque === undefined ? null : estoqueUnidades.arredondar(estoque / f, 7),
	};
}

/** GET /orcamentos_compra/:id — cabeçalho, fornecedor, parcelas e itens com a comparação e o giro. */
module.exports.read = async function (req, res) {
	try {
		// Orçamento exige 027.01 e pedido 028.01 (conferido depois de saber o que o registro é)
		const podeOrcamento = await helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId);
		const podePedido = await helper.verificarPermissao(regras.TIPOS.pedido.consultar.codigo, req.userId);
		if (!podeOrcamento && !podePedido) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [orc] = codigo ? await consultar(`
			SELECT c.CODIGO AS codigo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa, c.SITUACAO AS situacao,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
			       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) AS data_recebimento,
			       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) AS data_pedido,
			       DATE_FORMAT(c.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao,
			       c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_SERVICOS AS total_servicos, c.DESC_PROD AS desconto_produtos,
			       c.DESC_SERV AS desconto_servicos, c.VALOR_FRETE AS frete, c.OUTRAS_DESPESAS AS outras_despesas, c.TOTAL_IPI AS ipi, c.TOTAL_ICMS_ST AS icms_st,
			       c.TOTAL_GERAL AS total_geral, c.FRETE AS tipo_frete, c.CONTATO AS contato,
			       CONVERT(c.OBSERVACOES USING latin1) AS observacoes,
			       c.FORNECEDOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome, TRIM(f.RAZAO_SOCIAL) AS fornecedor_razao_social,
			       TRIM(f.CNPJ) AS fornecedor_documento, TRIM(f.CIDADE) AS fornecedor_cidade, TRIM(f.ESTADO) AS fornecedor_uf,
			       TRIM(f.TELEFONE) AS fornecedor_telefone, TRIM(f.CELULAR) AS fornecedor_celular, TRIM(f.email) AS fornecedor_email,
			       c.COMPRADOR AS comprador_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS comprador_nome,
			       c.SOLICITANTE AS solicitante_codigo, COALESCE(NULLIF(TRIM(s.NOME), ''), s.APELIDO) AS solicitante_nome,
			       fp.DESCRICAO AS forma_pagamento, COALESCE(NULLIF(TRIM(a.NOME), ''), a.APELIDO) AS aprovador_nome,
			       c.FORMA_PAGAMENTO AS forma_pagamento_codigo, c.QTDE_PGTO AS qtde_parcelas, c.PRIMEIRO_PGTO AS primeiro_pgto,
			       c.INTERVALO_PGTO AS intervalo_pgto, c.DEPART AS centro_custo_codigo, cc.NOME AS centro_custo_nome,
			       c.SETOR AS setor_codigo, se.NOME AS setor_nome, NULLIF(TRIM(c.NUMERO_PEDIDO_FORNECEDOR), '') AS numero_pedido_fornecedor,
			       c.status AS status_codigo, st.DESCRICAO AS status_nome, st.COR AS status_cor, c.DESTACAR AS destacar,
			       c.RETRABALHO_ID AS retrabalho_id, ${retrabalhoVinculos.SQL.texto('c')} AS retrabalho_texto
			  FROM ${P()}_principal.cad_comp c
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR
			  LEFT JOIN ${P()}_publico.cad_vend s ON s.CODIGO = c.SOLICITANTE AND c.SOLICITANTE > 0
			  LEFT JOIN ${P()}_publico.cad_vend a ON a.CODIGO = c.USUARIO_APROVACAO_ID AND c.USUARIO_APROVACAO_ID > 0
			  LEFT JOIN ${P()}_publico.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
			  LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = c.DEPART AND c.DEPART > 0
			  LEFT JOIN ${P()}_principal.setores se ON se.CODIGO = c.SETOR AND c.SETOR > 0
			  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.status
			 WHERE c.CODIGO = :codigo${await regras.visibilidade(req, 'c')}`, { codigo }) : [];
		if (!orc) return res.status(404).json({ message: 'Orçamento de compra não encontrado.' });
		const pedido = regras.ehPedido(orc.situacao, orc.data_pedido);
		if (pedido && !podePedido) return res.status(403).json({ message: regras.avisoPermissao(regras.TIPOS.pedido.consultar) });
		if (!pedido && !podeOrcamento) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);

		const itensBrutos = await consultar(`
			SELECT p.SEQUENCIA AS sequencia, p.PRODUTO AS produto_codigo, TRIM(d.DESCRICAO) AS descricao, TRIM(p.UNIDADE) AS unidade,
			       p.QUANTIDADE AS quantidade, p.UNITARIO AS unitario, p.DESCONTO AS desconto, TRIM(p.COMPLEMENTO) AS complemento,
			       p.ITEM_UNID AS item_unidade, p.FATOR_QTDE AS fator
			  FROM ${P()}_principal.pro_comp p
			  LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
			 WHERE p.ORDEM = :codigo
			 ORDER BY p.SEQUENCIA`, { codigo });
		const servicosBrutos = await servicosDoOrcamento(codigo);
		const parcelas = await consultar(`
			SELECT p.PARCELA AS parcela, p.VALOR AS valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, r.NOME AS tipo_recebimento,
			       p.TIPO_RECEB AS tipo_recebimento_codigo
			  FROM ${P()}_principal.par_comp p
			  LEFT JOIN ${P()}_financeiro.tip_rece r ON r.CODIGO = p.TIPO_RECEB
			 WHERE p.ORDEM = :codigo ORDER BY p.PARCELA`, { codigo });
		const observacoes = await consultar(`
			SELECT o.OBSERVACAO AS texto, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') AS data, o.HORA_CADASTRO AS hora,
			       COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS usuario
			  FROM ${P()}_principal.observacao_compras o
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = o.USUARIO_ID
			 WHERE o.ORCAMENTO_ID = :codigo ORDER BY o.ID DESC`, { codigo });

		const hoje = agora().data;
		const desde = new Date(Date.now() - DIAS_GIRO * 86400000).toISOString().slice(0, 10);
		const produtos = [...new Set(itensBrutos.map((i) => Number(i.produto_codigo)).filter(Boolean))];
		// analise=0 (edição no SAX Web): só os dados gravados, sem o histórico de compras e o giro
		const analisar = String(req.query.analise ?? '1') !== '0';
		const [compras, saidas, estoques] = analisar
			? await Promise.all([comprasDosProdutos(produtos), saidasDosProdutos(produtos, desde), estoqueDosProdutos(produtos)])
			: [new Map(), new Map(), new Map()];

		const itens = itensBrutos.map((i) => {
			const quantidade = numero(i.quantidade);
			const unitario = arred(i.unitario, 4);
			const desconto = arred(i.desconto);
			const fatorItem = numero(i.fator) || 1;
			const historico = (compras.get(Number(i.produto_codigo)) || []).map((c) => naUnidadeDoItem(c, fatorItem, i.unidade));
			const ultima = historico[0] || null;
			return {
				sequencia: i.sequencia, produto_codigo: i.produto_codigo, descricao: i.descricao || `Produto ${i.produto_codigo}`,
				complemento: i.complemento || '', unidade: i.unidade || '', item_unidade: Number(i.item_unidade) || 1, fator: numero(i.fator) || 1,
				quantidade, unitario, desconto,
				total: arred(quantidade * numero(i.unitario) - desconto),
				ultima_compra: ultima ? {
					...ultima,
					dias: diasEntre(ultima.data, hoje),
					variacao_preco: variacao(unitario, ultima.unitario_item),
					fornecedor_diferente: Number(ultima.fornecedor_codigo) !== Number(orc.fornecedor_codigo),
				} : null,
				compras_anteriores: historico.slice(1, 1 + COMPRAS_ANTERIORES),
				giro: analisar ? giroDoProduto(historico, quantidade, hoje, desde, saidas.get(Number(i.produto_codigo)), estoques.get(Number(i.produto_codigo)), fatorItem, i.unidade) : null,
			};
		});

		res.json({
			...orc,
			tipo: pedido ? 'pedido' : 'orcamento',
			situacao_nome: SITUACOES[orc.situacao] || orc.situacao,
			observacoes: String(orc.observacoes || '').replace(/\0/g, '').trim(),
			total_produtos: numero(orc.total_produtos), total_servicos: numero(orc.total_servicos), desconto_produtos: numero(orc.desconto_produtos),
			desconto_servicos: numero(orc.desconto_servicos),
			frete: numero(orc.frete), outras_despesas: numero(orc.outras_despesas), ipi: numero(orc.ipi), icms_st: numero(orc.icms_st),
			total_geral: numero(orc.total_geral),
			parcelas: parcelas.map((p) => ({ ...p, valor: numero(p.valor) })),
			observacoes_adicionais: observacoes,
			itens,
			servicos: servicosBrutos,
			giro_dias: DIAS_GIRO,
			permissoes: await permissoesDoUsuario(req),
			avaliacao_fornecedor: await avaliacaoDoOrcamento(req, orc, pedido),
		});
	} catch (erro) {
		console.error('Erro ao consultar orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar o orçamento de compra.' });
	}
};

async function avaliacaoAtiva() {
	return (await require('../../services/compras/avaliacao_fornecedor/config').parametros().catch(() => ({}))).ativa === true;
}

/**
 * Avaliação do fornecedor no orçamento (etapa 4): selo e, para orçamento ainda não finalizado, o que vai impedir a
 * finalização (homologação, classe C/D pelos parâmetros), já com as permissões do usuário. { ativa: false } desligada.
 */
async function avaliacaoDoOrcamento(req, orc, pedido) {
	try {
		const podeD = await helper.verificarPermissao('1029.05', req.userId);
		const podeC = await helper.verificarPermissao('1029.06', req.userId);
		const r = await seloAvaliacao.regrasDaCompra({ orcamento: Number(orc.codigo), fornecedor: Number(orc.fornecedor_codigo), podeD, podeC, justificativa: '' });
		if (!r.ativa) return { ativa: false };
		return { ativa: true, selo: r.selo, avisos: pedido ? [] : r.problemas.map((x) => x.mensagem), pode_classe_d: podeD, pode_classe_c: podeC };
	} catch (e) {
		console.error('[orcamento_compra] avaliação do fornecedor:', e.message);
		return { ativa: false };
	}
}

/** Lê o orçamento travado na transação; só orçamento em aberto pode ser aprovado ou reprovado. */
const LIMITE_ANALISE = 10;

/**
 * GET /orcamentos_compra/analise?codigos=1,2 — relatório "Análise de compras" (até 10 orçamentos).
 * Cada item compara o pedido com a última compra (notas de entrada até hoje, sem as do próprio orçamento) e mostra
 * o giro desde 01/01 do ano corrente (no mínimo os últimos 180 dias), como no modelo do relatório.
 */
module.exports.analise = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.relatorios.codigo, req.userId))) return semPermissao(res, 'gerar relatórios de orçamentos de compra', PERMISSAO.relatorios);
		const codigos = [...new Set(String(req.query.codigos || '').split(',').map((c) => parseInt(c, 10)).filter((c) => c > 0))];
		if (!codigos.length) return res.status(422).json({ message: 'Informe os orçamentos da análise.' });
		if (codigos.length > LIMITE_ANALISE) return res.status(422).json({ message: `A análise de compras aceita até ${LIMITE_ANALISE} orçamentos por vez.` });

		const cabecalhos = await consultar(`
			SELECT c.CODIGO AS codigo, c.FILIAL AS filial, c.SITUACAO AS situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
			       COALESCE(NULLIF(TRIM(e.RAZAO_SOCIAL), ''), NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa,
			       c.FORNECEDOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome, TRIM(f.RAZAO_SOCIAL) AS fornecedor_razao_social,
			       COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS comprador_nome, c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_GERAL AS total_geral
			  FROM ${P()}_principal.cad_comp c
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR
			 WHERE c.CODIGO IN (:codigos)${await regras.visibilidade(req, 'c')}`, { codigos });
		const itensBrutos = await consultar(`
			SELECT p.ORDEM AS orcamento, p.SEQUENCIA AS sequencia, p.PRODUTO AS produto_codigo, TRIM(d.DESCRICAO) AS descricao,
			       TRIM(p.UNIDADE) AS unidade, p.QUANTIDADE AS quantidade, p.UNITARIO AS unitario, p.DESCONTO AS desconto, p.FATOR_QTDE AS fator
			  FROM ${P()}_principal.pro_comp p
			  LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
			 WHERE p.ORDEM IN (:codigos)
			 ORDER BY p.ORDEM, p.SEQUENCIA`, { codigos });

		const produtos = [...new Set(itensBrutos.map((i) => Number(i.produto_codigo)).filter(Boolean))];
		const compras = await comprasDosProdutos(produtos);
		const porCodigo = new Map(cabecalhos.map((c) => [Number(c.codigo), c]));
		const hoje = agora().data;
		const minimo = new Date(Date.now() - DIAS_GIRO * 86400000).toISOString().slice(0, 10);
		const desde = `${hoje.slice(0, 4)}-01-01` < minimo ? `${hoje.slice(0, 4)}-01-01` : minimo;

		// Na ordem pedida (a da grid); códigos inexistentes ficam de fora
		const orcamentos = codigos.filter((c) => porCodigo.has(c)).map((codigo) => {
			const orc = porCodigo.get(codigo);

			const itens = itensBrutos.filter((i) => Number(i.orcamento) === codigo).map((i) => {
				const quantidade = numero(i.quantidade);
				const unitario = arred(i.unitario, 4);
				// Última compra e giro na unidade do item (a nota pode ter sido lançada em outra unidade)
				const fatorItem = numero(i.fator) || 1;
				const anteriores = (compras.get(Number(i.produto_codigo)) || []).filter((c) => c.pedido !== codigo).map((c) => naUnidadeDoItem(c, fatorItem, i.unidade));
				const ultima = anteriores[0] || null;
				const giro = giroDoProduto(anteriores, quantidade, hoje, desde, null, null, fatorItem, i.unidade);
				return {
					sequencia: i.sequencia, produto_codigo: i.produto_codigo, descricao: i.descricao || `Produto ${i.produto_codigo}`,
					unidade: i.unidade || '', quantidade, unitario,
					total: arred(quantidade * numero(i.unitario) - numero(i.desconto)),
					ultima_compra: ultima ? {
						data: ultima.data, fornecedor_codigo: ultima.fornecedor_codigo, fornecedor_nome: ultima.fornecedor_nome,
						unitario: ultima.unitario_item, numero_nf: ultima.numero_nf,
						quantidade_nota: ultima.quantidade, unidade_nota: ultima.unidade, unitario_nota: ultima.unitario,
						dias: diasEntre(ultima.data, hoje),
						variacao_preco: variacao(unitario, ultima.unitario_item),
						fornecedor_diferente: Number(ultima.fornecedor_codigo) !== Number(orc.fornecedor_codigo),
					} : null,
					giro: {
						compras: giro.compras, intervalo_medio: giro.intervalo_medio, dias_desde_ultima: giro.dias_desde_ultima, ritmo: giro.ritmo,
						quantidade_media: giro.quantidade_media, variacao_quantidade: giro.variacao_quantidade, quantidades: giro.quantidades.slice(-6),
					},
				};
			});
			return {
				...orc,
				situacao_nome: SITUACOES[orc.situacao] || orc.situacao,
				total_produtos: numero(orc.total_produtos), total_geral: numero(orc.total_geral),
				periodo: { inicio: desde, fim: hoje },
				itens,
			};
		});
		res.json({ data: orcamentos, limite: LIMITE_ANALISE });
	} catch (erro) {
		console.error('Erro ao gerar a análise de compras:', erro);
		res.status(500).json({ message: 'Erro ao gerar a análise de compras.' });
	}
};

async function orcamentoEmAberto(codigo, transaction, visivel = '') {
	const [orc] = await consultar(
		`SELECT c.CODIGO AS codigo, c.SITUACAO AS situacao, DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d') AS data_pedido,
		        DATE_FORMAT(c.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao, c.USUARIO_APROVACAO_ID AS usuario_aprovacao
		   FROM ${P()}_principal.cad_comp c WHERE c.CODIGO = :codigo${visivel} FOR UPDATE`, { codigo }, transaction);
	return orc || null;
}

async function nomeUsuario(codigo) {
	const [u] = await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) AS nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :codigo`, { codigo });
	return (u && u.nome) || `usuário ${codigo}`;
}

/** Data e hora "dd/mm/aaaa hh:mm" a partir de 'AAAA-MM-DD HH:MM:SS'. */
const dataHoraTexto = (d) => `${String(d).slice(0, 10).split('-').reverse().join('/')} ${String(d).slice(11, 16)}`;

/** Texto gravado em observacao_compras (histórico do orçamento, que não sai impresso), até 600 caracteres. */
function textoDecisao({ aprovar, quem, onde, dataHora, motivo }) {
	const base = `${aprovar ? 'Aprovado' : 'Reprovado'} por ${quem} ${onde} em ${dataHoraTexto(dataHora)}.`;
	return paraLatin1(aprovar || !motivo ? base : `${base} Motivo: ${motivo}`).slice(0, 600);
}

/**
 * Aviso no sino do comprador do orçamento (cad_comp.COMPRADOR = cad_vend.CODIGO), depois de gravar: falha não desfaz a
 * decisão. Não avisa quando o comprador é quem decidiu, está zerado, não existe, está inativo ou bloqueado (só log).
 */
async function avisarComprador(codigo, { aprovar, usuario, quem, onde, motivo }) {
	try {
		const [o] = await consultar(`
			SELECT c.COMPRADOR AS comprador, c.TOTAL_GERAL AS total_geral, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor,
			       v.CODIGO AS comprador_existe, v.ATIVO AS ativo, v.BLOQUEADO AS bloqueado
			  FROM ${P()}_principal.cad_comp c
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR
			 WHERE c.CODIGO = :codigo`, { codigo });
		const comprador = Number(o && o.comprador) || 0;
		let motivoSemAviso = '';
		if (!comprador) motivoSemAviso = 'sem comprador';
		else if (comprador === Number(usuario)) motivoSemAviso = 'o comprador é quem decidiu';
		else if (!o.comprador_existe) motivoSemAviso = `comprador ${comprador} não cadastrado`;
		else if (String(o.ativo || 'S').toUpperCase() === 'N') motivoSemAviso = `comprador ${comprador} inativo`;
		else if (String(o.bloqueado || 'N').toUpperCase() === 'S') motivoSemAviso = `comprador ${comprador} bloqueado`;
		if (motivoSemAviso) {
			console.log(`[Orçamento de compra ${codigo}] aviso ao comprador não enviado: ${motivoSemAviso}.`);
			return null;
		}
		const decisao = aprovar ? 'aprovado' : 'reprovado';
		const mensagem = [
			`O orçamento de compra ${codigo}${o.fornecedor ? ` do fornecedor ${String(o.fornecedor).trim()}` : ''}, no valor de ${moedaBr(o.total_geral)}, foi ${decisao} por ${quem} ${onde}.`,
			!aprovar && motivo ? `Motivo: ${motivo}` : '',
			aprovar ? 'Agora ele pode ser finalizado para virar pedido.' : '',
		].filter(Boolean).join(' ');
		return await notificacao.criar(comprador, {
			tipo: 'COMPRA', titulo: `Orçamento de compra ${codigo} ${decisao}`, mensagem,
			link: `purchase/purchase_quotes/view/${codigo}`, registroTabela: 'cad_comp', registroId: codigo,
		});
	} catch (erro) {
		console.error(`[Orçamento de compra ${codigo}] aviso ao comprador:`, erro.message);
		return null;
	}
}

/**
 * Aprovar/reprovar (aplicativo e SAX Web: { motivo, origem: 'web' | 'app' }), como o SAX desktop (uAprovarOrdemCompra.pas):
 * - aprovar (027.10): o orçamento continua em aberto (EA) e ganha DATA_APROVACAO + USUARIO_APROVACAO_ID; a data do pedido
 *   e a situação de pedido (AI/AP) só vêm no Finalizar (orcamento_compra_acoes.js), que exige EA com DATA_APROVACAO.
 *   Já aprovado responde 409.
 * - reprovar (027.07, motivo obrigatório): situação RE, também para um EA já aprovado (como no desktop).
 * Nos dois: histórico em observacao_compras, auditoria e aviso no sino do comprador.
 */
async function decidir(req, res, { aprovar }) {
	const permissao = aprovar ? PERMISSAO.aprovar : PERMISSAO.reprovar;
	if (!(await helper.verificarPermissao(permissao.codigo, req.userId))) {
		return semPermissao(res, aprovar ? 'aprovar orçamentos de compra' : 'reprovar orçamentos de compra', permissao);
	}
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const motivo = String((req.body && req.body.motivo) || '').trim();
	const onde = req.body && req.body.origem === 'web' ? 'pelo MaestriaTech' : 'pelo aplicativo';
	if (!aprovar && !motivo) return res.status(422).json({ message: 'Informe o motivo da reprovação.', erros: ['Informe o motivo da reprovação.'] });
	if (motivo.length > 500) return res.status(422).json({ message: 'O motivo deve ter até 500 caracteres.', erros: ['O motivo deve ter até 500 caracteres.'] });

	const quando = agora();
	const usuario = Number(req.userId) || 0;
	const quem = await nomeUsuario(usuario);
	let antes = null;
	let devolvidas = [];
	const visivel = await regras.visibilidade(req, 'c');
	const resultado = await db_principal.transaction(async (transaction) => {
		const orc = codigo ? await orcamentoEmAberto(codigo, transaction, visivel) : null;
		if (!orc) return { status: 404, message: 'Orçamento de compra não encontrado.' };
		if (orc.situacao !== 'EA') {
			return { status: 409, message: `O orçamento ${codigo} não está mais em aberto (situação: ${SITUACOES[orc.situacao] || orc.situacao}). Atualize a lista.` };
		}
		if (aprovar && dataValida(String(orc.data_aprovacao || '').slice(0, 10))) {
			return { status: 409, message: `O orçamento ${codigo} já foi aprovado em ${dataHoraBr(orc.data_aprovacao)}. Atualize a lista.` };
		}
		antes = orc;
		// Mesmas colunas que o SAX desktop grava: aprovar mantém EA com a data e o usuário da aprovação; reprovar = RE
		await db_principal.query(`
			UPDATE ${P()}_principal.cad_comp
			   SET SITUACAO = :situacao, DATA_APROVACAO = :dataHora, USUARIO_APROVACAO_ID = :usuario
			 WHERE CODIGO = :codigo AND SITUACAO = 'EA'`,
			{ replacements: { situacao: aprovar ? 'EA' : 'RE', dataHora: quando.dataHora, usuario, codigo }, transaction });
		const texto = textoDecisao({ aprovar, quem, onde, dataHora: quando.dataHora, motivo });
		await db_principal.query(`
			INSERT INTO ${P()}_principal.observacao_compras (ORCAMENTO_ID, USUARIO_ID, DATA_CADASTRO, HORA_CADASTRO, OBSERVACAO)
			VALUES (:codigo, :usuario, :data, :hora, :texto)`,
			{ replacements: { codigo, usuario, data: quando.data, hora: quando.hora, texto }, transaction });
		// Reprovado: as solicitações de compra ligadas a ele voltam para aguardando na hora (decisão 5 de 13/11/2026)
		if (!aprovar) devolvidas = await require('./solicitacao_compra_vinculo').devolverDoOrcamento(codigo, transaction);
		return { status: 200 };
	});
	if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });

	await auditoria.registrar(req, {
		...LOG, registroId: codigo, acao: 'A',
		antes: { situacao: SITUACOES.EA, data_aprovacao: dataHoraBr(antes.data_aprovacao), aprovado_por: '' },
		depois: {
			situacao: aprovar ? `${SITUACOES.EA} (aprovado)` : SITUACOES.RE,
			data_aprovacao: dataHoraBr(quando.dataHora), aprovado_por: quem, motivo,
		},
		descricao: `nº ${codigo} ${aprovar ? 'aprovado' : 'reprovado'} ${onde}`,
	});
	await avisarComprador(codigo, { aprovar, usuario, quem, onde, motivo });
	// E-mail ao comprador pelos parâmetros da empresa, sem segurar a resposta (a decisão já foi gravada)
	require('../../services/compras/orcamento_compra_email').avisarComprador(codigo, aprovar ? 'aprovado' : 'reprovado', { quem, motivo });
	if (devolvidas.length) {
		await require('./solicitacao_compra_vinculo').depoisDeDevolver(req, devolvidas, { orcamento: codigo, pedido: false, motivo: 'reprovado' })
			.catch((e) => console.error(`[Orçamento de compra ${codigo}] solicitações devolvidas:`, e.message));
	}
	res.json({
		message: aprovar ? `Orçamento ${codigo} aprovado. Finalize-o para virar pedido.` : `Orçamento ${codigo} reprovado.`,
		codigo, situacao: aprovar ? 'EA' : 'RE', data_aprovacao: quando.dataHora,
	});
}

module.exports.aprovar = async function (req, res) {
	try {
		await decidir(req, res, { aprovar: true });
	} catch (erro) {
		console.error('Erro ao aprovar orçamento de compra:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao aprovar o orçamento. Nada foi gravado.' });
	}
};

module.exports.reprovar = async function (req, res) {
	try {
		await decidir(req, res, { aprovar: false });
	} catch (erro) {
		console.error('Erro ao reprovar orçamento de compra:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao reprovar o orçamento. Nada foi gravado.' });
	}
};

/* ---------- Cadastro pelo SAX Web (027.02 Novo, 027.03 Alterar) ---------- */

const FRETES = { S: 'Sem frete', F: 'Por conta do destinatário (FOB)', C: 'Por conta do emitente (CIF)', T: 'Por conta de terceiros' };
const LIMITE_ITENS = 500;
const LIMITE_PARCELAS = 360;

const LOG_CADASTRO = {
	tabela: 'cad_comp',
	entidade: 'Orçamento de compra',
	rotulos: {
		empresa: 'Empresa', fornecedor: 'Fornecedor', comprador: 'Comprador', solicitante: 'Solicitante', setor: 'Setor de estoque',
		retrabalho: 'Retrabalho', centro_custo: 'Centro de custo', status: 'Status', data_recebimento: 'Previsão de entrega', contato: 'Contato',
		numero_pedido_fornecedor: 'Nº do pedido no fornecedor', tipo_frete: 'Frete', valor_frete: 'Valor do frete',
		outras_despesas: 'Outras despesas', forma_pagamento: 'Forma de pagamento', tipo_recebimento: 'Tipo de pagamento',
		observacoes: 'Observações', itens: 'Produtos', servicos: 'Serviços', parcelas: 'Parcelas', total_geral: 'Total geral',
		rateio: 'Rateio',
	},
};

const moedaBr = (v) => `R$ ${numero(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qtdBr = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const dataBr = (d) => (dataValida(d) ? d.split('-').reverse().join('/') : '');
const dataHoraBr = (d) => (dataValida(String(d || '').slice(0, 10)) ? `${dataBr(String(d).slice(0, 10))} ${String(d).slice(11, 16)}`.trim() : '');
const nomeColaborador = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), ${a}.APELIDO)`;

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '\u2014': '-', '\u2013': '-', '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2026': '...', '\u2022': '-', '\u00a0': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

/**
 * GET /orcamentos_compra/padroes — sugestões para um orçamento novo: empresa, setor, centro de custo e tipo de
 * pagamento do último orçamento do usuário (ou do último lançado), e o usuário como comprador.
 */
module.exports.padroes = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId))) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);
		const usuario = Number(req.userId) || 0;
		const [ultimo] = await consultar(`
			SELECT c.FILIAL AS filial, c.SETOR AS setor_codigo, se.NOME AS setor_nome, c.DEPART AS centro_custo_codigo, cc.NOME AS centro_custo_nome,
			       (SELECT p.TIPO_RECEB FROM ${P()}_principal.par_comp p WHERE p.ORDEM = c.CODIGO ORDER BY p.PARCELA LIMIT 1) AS tipo_recebimento_codigo
			  FROM ${P()}_principal.cad_comp c
			  LEFT JOIN ${P()}_principal.setores se ON se.CODIGO = c.SETOR AND c.SETOR > 0
			  LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = c.DEPART AND c.DEPART > 0
			 ORDER BY (c.COMPRADOR = :usuario) DESC, c.CODIGO DESC
			 LIMIT 1`, { usuario });
		const [comprador] = await consultar(
			`SELECT v.CODIGO AS codigo, ${nomeColaborador('v')} AS nome FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = :usuario`, { usuario });
		// Parâmetros: observações e frete do orçamento novo vêm da empresa do login (Empresa > Parâmetros), como no desktop;
		// as regras dos itens, da empresa do orçamento (?filial=) ou da sugerida
		const filialRegras = parseInt(req.query.filial, 10) || (ultimo ? ultimo.filial : 0);
		const [doLogin, daEmpresa] = await Promise.all([regras.parametros(null), regras.parametros(filialRegras)]);
		res.json({
			observacoes_padrao: doLogin.observacoes_padrao,
			tipo_frete_padrao: doLogin.frete_padrao,
			regras: {
				data_parcelas: daEmpresa.data_parcelas, permitir_unitario_zero: daEmpresa.permitir_unitario_zero, bloquear_inativo: daEmpresa.bloquear_inativo,
				bloquear_repetido: daEmpresa.bloquear_repetido, agrupar_repetidos: daEmpresa.agrupar_repetidos, aprovar_automatico: daEmpresa.aprovar_automatico,
			},
			filial: ultimo ? ultimo.filial : null,
			comprador_codigo: comprador ? comprador.codigo : null,
			comprador_nome: comprador ? comprador.nome : null,
			setor_codigo: ultimo && ultimo.setor_nome ? ultimo.setor_codigo : null,
			setor_nome: ultimo ? ultimo.setor_nome : null,
			centro_custo_codigo: ultimo && ultimo.centro_custo_nome ? ultimo.centro_custo_codigo : null,
			centro_custo_nome: ultimo ? ultimo.centro_custo_nome : null,
			tipo_recebimento_codigo: ultimo ? ultimo.tipo_recebimento_codigo : null,
			fretes: FRETES,
		});
	} catch (erro) {
		console.error('Erro ao carregar padrões do orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os dados iniciais do orçamento.' });
	}
};

/**
 * Serviços do orçamento/pedido (ser_comp, tabela do desktop): quantidade e unitário com 2 casas, desconto em valor
 * total da linha (o VDESC_SERV do CadOrdemCompras.pas) e APROVADO 'A' (conta no total) ou 'R' (reprovado).
 */
async function servicosDoOrcamento(codigo, transaction) {
	const linhas = await consultar(`
		SELECT s.SEQUENCIA AS sequencia, s.SERVICO AS servico, TRIM(cs.APLICACAO) AS descricao, TRIM(g.NOME) AS grupo,
		       s.QUANTIDADE AS quantidade, s.UNITARIO AS unitario, s.DESCONTO AS desconto, s.APROVADO AS aprovado,
		       s.QTDE_MOV AS qtde_mov, s.QTDE_FATURADA AS qtde_faturada
		  FROM ${P()}_principal.ser_comp s
		  LEFT JOIN ${P()}_publico.cad_serv cs ON cs.CODIGO = s.SERVICO
		  LEFT JOIN ${P()}_publico.cad_sgru g ON g.CODIGO = cs.GRUPO AND cs.GRUPO > 0
		 WHERE s.ORDEM = :codigo ORDER BY s.SEQUENCIA, s.CODIGO`, { codigo }, transaction);
	return linhas.map((l) => {
		const quantidade = arred(l.quantidade);
		const unitario = arred(l.unitario);
		const desconto = arred(l.desconto);
		return {
			sequencia: Number(l.sequencia), servico: Number(l.servico), descricao: l.descricao || `Serviço ${l.servico}`, grupo: l.grupo || '',
			quantidade, unitario, desconto, total: arred(quantidade * unitario - desconto),
			aprovado: String(l.aprovado || '').toUpperCase() === 'R' ? 'R' : 'A',
			qtde_mov: arred(l.qtde_mov), qtde_faturada: arred(l.qtde_faturada),
		};
	});
}

/**
 * Valida os serviços do corpo (ser_comp): serviço do cadastro e ativo, quantidade e unitário com 2 casas (as colunas
 * de ser_comp são decimal(10,2)), desconto em valor total da linha entre zero e o valor da linha, APROVADO A/R.
 * `atuais` = códigos já gravados no orçamento (serviço inativo que já estava continua aceito).
 */
async function validarServicos(brutos, param, erros, atuais = new Set()) {
	const lista = Array.isArray(brutos) ? brutos : [];
	if (lista.length > LIMITE_ITENS) erros.push(`O orçamento pode ter até ${LIMITE_ITENS} serviços.`);
	const inteiro = (v) => parseInt(v, 10) || 0;
	const cadastro = await nomesPorCodigo(`SELECT CODIGO AS codigo, TRIM(APLICACAO) AS nome, ATIVO AS ativo FROM ${P()}_publico.cad_serv WHERE CODIGO IN (:codigos)`,
		lista.map((i) => inteiro(i && i.servico)));
	return lista.slice(0, LIMITE_ITENS).map((i, n) => {
		const rotulo = `Serviço da linha ${n + 1}`;
		const servico = inteiro(i && i.servico);
		const sv = cadastro.get(servico);
		if (!servico) { erros.push(`${rotulo}: escolha o serviço.`); return null; }
		if (!sv) { erros.push(`${rotulo}: serviço ${servico} não encontrado.`); return null; }
		if (sv.ativo === 'N' && !atuais.has(servico)) erros.push(`${rotulo}: o serviço ${servico} - ${sv.nome} está inativo.`);
		const quantidade = Number(i.quantidade);
		const unitario = Number(i.unitario);
		const desconto = Number(i.desconto || 0);
		if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > 99999999) erros.push(`${rotulo}: a quantidade de ${servico} - ${sv.nome} deve ser maior que zero.`);
		if (!Number.isFinite(unitario) || unitario < 0 || unitario > 99999999 || (unitario === 0 && !param.permitir_unitario_zero)) {
			erros.push(`${rotulo}: informe o preço unitário de ${servico} - ${sv.nome} (o valor unitário deve ser maior que 0 (zero)).`);
		}
		// ser_comp.QUANTIDADE e UNITARIO são decimal(10,2): mais casas seriam cortadas pelo banco
		const casas2 = (v) => Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
		if (Number.isFinite(quantidade) && quantidade > 0 && !casas2(quantidade)) erros.push(`${rotulo}: a quantidade de ${servico} - ${sv.nome} aceita até 2 casas decimais.`);
		if (Number.isFinite(unitario) && unitario > 0 && !casas2(unitario)) erros.push(`${rotulo}: o preço unitário de ${servico} - ${sv.nome} aceita até 2 casas decimais.`);
		const q = arred(quantidade);
		const u = arred(unitario);
		const bruto = arred((Number.isFinite(q) ? q : 0) * (Number.isFinite(u) ? u : 0));
		if (!Number.isFinite(desconto) || desconto < 0 || arred(desconto) > bruto) erros.push(`${rotulo}: o desconto de ${servico} - ${sv.nome} deve ficar entre zero e o valor do serviço.`);
		const aprovado = String(i.aprovado || 'A').toUpperCase() === 'R' ? 'R' : 'A';
		return { servico, nome: sv.nome, quantidade: q || 0, unitario: u || 0, desconto: arred(desconto) || 0, bruto, aprovado };
	}).filter(Boolean);
}

/** Unidades de compra do produto (unid_prod), com a padrão de entrada primeiro. */
async function unidadesDosProdutos(produtos) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`
		SELECT PRODUTO AS produto, ITEM AS item, TRIM(SIGLA) AS sigla, TRIM(DESCRICAO) AS descricao, FATOR_QTDE AS fator_qtde,
		       FATOR_VAL AS fator_val, PADR_ENT AS padrao_entrada
		  FROM ${P()}_publico.unid_prod WHERE PRODUTO IN (:produtos) ORDER BY PRODUTO, (PADR_ENT = 'S') DESC, ITEM`, { produtos });
	const mapa = new Map();
	for (const l of linhas) {
		const lista = mapa.get(Number(l.produto)) || [];
		lista.push({ item: Number(l.item), sigla: l.sigla || 'UND', descricao: l.descricao || '', fator_qtde: numero(l.fator_qtde) || 1, fator_val: numero(l.fator_val) || 1, padrao_entrada: l.padrao_entrada === 'S' });
		mapa.set(Number(l.produto), lista);
	}
	return mapa;
}

/**
 * GET /orcamentos_compra/produto/:codigo?fornecedor= — dados para lançar o produto no orçamento: unidades,
 * custos, estoque e as últimas compras (geral e do fornecedor informado), para sugerir o preço.
 */
module.exports.produto = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId))) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);
		const codigo = parseInt(req.params.codigo, 10) || 0;
		const [prod] = codigo ? await consultar(`
			SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao, ATIVO AS ativo, GRADE AS grade, ULT_CUSTO AS ult_custo, CUSTO_MEDIO AS custo_medio
			  FROM ${P()}_publico.cad_prod WHERE CODIGO = :codigo`, { codigo }) : [];
		if (!prod) return res.status(404).json({ message: 'Produto não encontrado.' });

		const [unidades, compras, estoques] = await Promise.all([unidadesDosProdutos([codigo]), comprasDosProdutos([codigo]), estoqueDosProdutos([codigo])]);
		const historico = compras.get(codigo) || [];
		const fornecedor = parseInt(req.query.fornecedor, 10) || 0;
		res.json({
			...prod,
			ult_custo: numero(prod.ult_custo), custo_medio: numero(prod.custo_medio), com_grade: Number(prod.grade) > 0,
			unidades: unidades.get(codigo) || [{ item: 1, sigla: 'UND', descricao: 'UNIDADE', fator_qtde: 1, fator_val: 1, padrao_entrada: true }],
			// Estoque na unidade base (a de fator 1); as compras trazem unitario_base para o preço sugerido em qualquer unidade
			estoque_atual: estoques.has(codigo) ? estoques.get(codigo) : null,
			unidade_base: ((unidades.get(codigo) || []).find((u) => Math.abs(u.fator_qtde - 1) < 1e-7) || (unidades.get(codigo) || [])[0] || {}).sigla || '',
			ultima_compra: historico[0] || null,
			ultima_compra_fornecedor: fornecedor ? historico.find((c) => Number(c.fornecedor_codigo) === fornecedor) || null : null,
		});
	} catch (erro) {
		console.error('Erro ao consultar produto para orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar o produto.' });
	}
};

/** Confere se os códigos existem; devolve um mapa codigo -> nome. */
async function nomesPorCodigo(sql, codigos) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(sql, { codigos: lista });
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

/**
 * Valida o corpo enviado pela tela e monta o que será gravado. Totais calculados aqui, como o desktop:
 * produtos = Σ quantidade × unitário; desconto = Σ desconto dos itens; total = produtos − desconto + frete +
 * outras despesas. O frete é rateado nos itens pelo valor. As parcelas precisam somar o total.
 */
async function montarOrcamento(corpo, { unitarioZero = false, req = null, retrabalhoAtual = 0, vencimentosGravados = [] } = {}) {
	const erros = [];
	const b = corpo || {};
	const inteiro = (v) => parseInt(v, 10) || 0;
	const texto = (v, max, rotulo) => {
		const t = paraLatin1(v).trim();
		if (t.length > max) erros.push(`${rotulo}: até ${max} caracteres.`);
		return t.slice(0, max);
	};
	const valor = (v, rotulo) => {
		const n = Number(v ?? 0);
		if (!Number.isFinite(n) || n < 0) { erros.push(`${rotulo}: informe um valor igual ou maior que zero.`); return 0; }
		return arred(n);
	};

	const d = {
		filial: inteiro(b.filial), fornecedor: inteiro(b.fornecedor), comprador: inteiro(b.comprador), solicitante: inteiro(b.solicitante),
		setor: inteiro(b.setor), centro_custo: inteiro(b.centro_custo), status: inteiro(b.status) || null,
		forma_pagamento: inteiro(b.forma_pagamento), tipo_recebimento: inteiro(b.tipo_recebimento),
		data_recebimento: dataValida(b.data_recebimento), contato: texto(b.contato, 20, 'Contato'),
		numero_pedido_fornecedor: texto(b.numero_pedido_fornecedor, 50, 'Nº do pedido no fornecedor'),
		observacoes: texto(b.observacoes, 5000, 'Observações'),
		tipo_frete: FRETES[String(b.tipo_frete || 'S').toUpperCase()] ? String(b.tipo_frete || 'S').toUpperCase() : null,
		valor_frete: valor(b.valor_frete, 'Valor do frete'), outras_despesas: valor(b.outras_despesas, 'Outras despesas'),
		qtde_parcelas: 0, primeiro_pgto: Math.max(inteiro(b.primeiro_pgto), 0), intervalo_pgto: Math.max(inteiro(b.intervalo_pgto), 0),
	};
	if (b.data_recebimento && !d.data_recebimento) erros.push('Previsão de entrega: data inválida.');
	// Parâmetros da empresa do orçamento (VER_INATIVO, VER_REPETIDO, UNIT_ZERADO) e do sistema (AGRUPA_PRODUTOS_VENDA, APROVAR_ORCAMENTO_COMPRA_AUTOMA)
	const param = await regras.parametros(d.filial);
	if (!d.tipo_frete) { erros.push('Frete: opção inválida.'); d.tipo_frete = 'S'; }
	// Retrabalho vinculado (opcional): fora do corpo (aplicativo, cotação), a alteração mantém o gravado
	const retrabalho = await retrabalhoVinculos.validar(req, b.retrabalho_id, { atual: retrabalhoAtual });
	if (retrabalho.erro) erros.push(retrabalho.erro);
	d.retrabalho_id = retrabalho.valor;
	if (d.tipo_frete === 'S' && d.valor_frete > 0) erros.push('Valor do frete: escolha quem paga o frete ou deixe o valor zerado.');

	const [empresas, fornecedores, colaboradores, setores, centros, status, formas, tipos] = await Promise.all([
		nomesPorCodigo(`SELECT FILIAL AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ) AS nome FROM ${P()}_principal.empresas WHERE FILIAL IN (:codigos)`, [d.filial]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, ${SQL_NOME_FORNECEDOR('f')} AS nome, ATIVO AS ativo FROM ${P()}_publico.cad_forn f WHERE CODIGO IN (:codigos)`, [d.fornecedor]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, ${nomeColaborador('v')} AS nome FROM ${P()}_publico.cad_vend v WHERE CODIGO IN (:codigos)`, [d.comprador, d.solicitante]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, NOME AS nome, FILIAL AS filial, ATIVO AS ativo FROM ${P()}_principal.setores WHERE CODIGO IN (:codigos)`, [d.setor]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, NOME AS nome FROM ${P()}_principal.centro_custo WHERE CODIGO IN (:codigos)`, [d.centro_custo]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, DESCRICAO AS nome FROM ${P()}_publico.cad_status WHERE CODIGO IN (:codigos)`, [d.status]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, DESCRICAO AS nome FROM ${P()}_publico.cad_fpgt WHERE CODIGO IN (:codigos)`, [d.forma_pagamento]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, NOME AS nome FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:codigos)`, [d.tipo_recebimento]),
	]);
	if (!d.filial) erros.push('Informe a empresa.');
	else if (!empresas.has(d.filial)) erros.push(`Empresa ${d.filial} não encontrada.`);
	if (!d.fornecedor) erros.push('Informe o fornecedor.');
	else if (!fornecedores.has(d.fornecedor)) erros.push(`Fornecedor ${d.fornecedor} não encontrado.`);
	else if (fornecedores.get(d.fornecedor).ativo === 'N') erros.push(`O fornecedor ${d.fornecedor} - ${fornecedores.get(d.fornecedor).nome} está inativo.`);
	if (!d.comprador) erros.push('Informe o comprador.');
	else if (!colaboradores.has(d.comprador)) erros.push(`Comprador ${d.comprador} não encontrado.`);
	if (d.solicitante && !colaboradores.has(d.solicitante)) erros.push(`Solicitante ${d.solicitante} não encontrado.`);
	if (!d.setor) erros.push('Informe o setor de estoque que vai receber os produtos.');
	else if (!setores.has(d.setor)) erros.push(`Setor de estoque ${d.setor} não encontrado.`);
	else if (setores.get(d.setor).ativo === 'N') erros.push(`O setor de estoque ${d.setor} - ${setores.get(d.setor).nome} está inativo.`);
	if (d.centro_custo && !centros.has(d.centro_custo)) erros.push(`Centro de custo ${d.centro_custo} não encontrado.`);
	if (d.status && !status.has(d.status)) erros.push(`Status ${d.status} não encontrado.`);
	if (d.forma_pagamento && !formas.has(d.forma_pagamento)) erros.push(`Forma de pagamento ${d.forma_pagamento} não encontrada.`);

	// Itens (produtos) e serviços: ao menos um dos dois (o orçamento pode ser só de serviços, como no desktop)
	const brutos = Array.isArray(b.itens) ? b.itens : [];
	const servicos = await validarServicos(b.servicos, param, erros, new Set((b._servicos_atuais || []).map(Number)));
	if (!brutos.length && !(Array.isArray(b.servicos) && b.servicos.length)) erros.push('Inclua ao menos um produto ou um serviço.');
	if (brutos.length > LIMITE_ITENS) erros.push(`O orçamento pode ter até ${LIMITE_ITENS} produtos.`);
	const codigosProdutos = brutos.map((i) => inteiro(i && i.produto));
	const [produtos, unidades] = await Promise.all([
		nomesPorCodigo(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome, GRADE AS grade, ULT_CUSTO AS ult_custo, CUSTO_MEDIO AS custo_medio, ATIVO AS ativo
		                  FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:codigos)`, codigosProdutos),
		unidadesDosProdutos([...new Set(codigosProdutos.filter(Boolean))]),
	]);
	const itens = brutos.slice(0, LIMITE_ITENS).map((i, n) => {
		const rotulo = `Produto da linha ${n + 1}`;
		const produto = inteiro(i && i.produto);
		const p = produtos.get(produto);
		if (!produto) { erros.push(`${rotulo}: escolha o produto.`); return null; }
		if (!p) { erros.push(`${rotulo}: produto ${produto} não encontrado.`); return null; }
		if (Number(p.grade) > 0) erros.push(`${rotulo}: ${produto} - ${p.nome} tem grade; lance este produto pelo MaestriaTech desktop.`);
		if (param.bloquear_inativo && p.ativo === 'N') erros.push(`${rotulo}: o produto ${produto} - ${p.nome} está inativo.`);
		const lista = unidades.get(produto) || [{ item: 1, sigla: 'UND', fator_qtde: 1, fator_val: 1 }];
		const unidade = lista.find((u) => u.item === inteiro(i.item_unidade)) || (i.item_unidade ? null : lista[0]);
		if (!unidade) erros.push(`${rotulo}: unidade inválida para ${produto} - ${p.nome}.`);
		const quantidade = Number(i.quantidade);
		const unitario = Number(i.unitario);
		const desconto = Number(i.desconto || 0);
		if (!Number.isFinite(quantidade) || quantidade <= 0) erros.push(`${rotulo}: a quantidade de ${produto} - ${p.nome} deve ser maior que zero.`);
		// UNIT_ZERADO = N: o valor unitário deve ser maior que zero; S: aceita zero
		if (!Number.isFinite(unitario) || unitario < 0 || (unitario === 0 && !param.permitir_unitario_zero && !unitarioZero)) {
			erros.push(`${rotulo}: informe o preço unitário de ${produto} - ${p.nome} (o valor unitário deve ser maior que 0 (zero)).`);
		}
		const bruto = arred((Number(quantidade) || 0) * (Number(unitario) || 0));
		if (!Number.isFinite(desconto) || desconto < 0 || desconto > bruto) erros.push(`${rotulo}: o desconto de ${produto} - ${p.nome} deve ficar entre zero e o valor do item.`);
		const complemento = paraLatin1(i.complemento).trim();
		if (complemento.length > 255) erros.push(`${rotulo}: complemento com até 255 caracteres.`);
		return {
			produto, nome: p.nome, unidade: unidade || { item: 1, sigla: 'UND', fator_qtde: 1, fator_val: 1 },
			quantidade: Math.round((Number(quantidade) || 0) * 1e7) / 1e7, unitario: Math.round((Number(unitario) || 0) * 1e7) / 1e7,
			desconto: arred(desconto), bruto, complemento: complemento.slice(0, 255),
			ult_custo: numero(p.ult_custo), custo_medio: numero(p.custo_medio),
		};
	}).filter(Boolean);

	// Produto repetido (mesmo produto e unidade): AGRUPA_PRODUTOS_VENDA soma a quantidade na primeira linha;
	// sem agrupar, VER_REPETIDO da empresa recusa ("Este Produto já está incluso")
	if (param.agrupar_repetidos || param.bloquear_repetido) {
		const vistos = new Map();
		for (let n = 0; n < itens.length; n++) {
			const i = itens[n];
			const chave = `${i.produto}|${i.unidade.item}`;
			if (!vistos.has(chave)) { vistos.set(chave, i); continue; }
			const primeiro = vistos.get(chave);
			if (param.agrupar_repetidos) {
				primeiro.quantidade = Math.round((primeiro.quantidade + i.quantidade) * 1e7) / 1e7;
				primeiro.desconto = arred(primeiro.desconto + i.desconto);
				primeiro.bruto = arred(primeiro.quantidade * primeiro.unitario);
				if (!primeiro.complemento && i.complemento) primeiro.complemento = i.complemento;
				i.agrupado = true;
			} else {
				erros.push(`O produto ${i.produto} - ${i.nome} já está incluso no orçamento (${i.unidade.sigla || 'UND'}): ajuste a quantidade na primeira linha.`);
			}
		}
		for (let n = itens.length - 1; n >= 0; n--) if (itens[n].agrupado) itens.splice(n, 1);
	}

	const totalProdutos = arred(itens.reduce((s, i) => s + i.bruto, 0));
	const descontoProdutos = arred(itens.reduce((s, i) => s + i.desconto, 0));
	// Serviços: só os aprovados (APROVADO 'A') entram nos totais, como o CadOrdemCompras.pas (TOTAL_SERVICOS e DESC_SERV)
	const aprovados = servicos.filter((sv) => sv.aprovado === 'A');
	const totalServicos = arred(aprovados.reduce((s, i) => s + i.bruto, 0));
	const descontoServicos = arred(aprovados.reduce((s, i) => s + i.desconto, 0));
	const totalGeral = arred(totalProdutos - descontoProdutos + totalServicos - descontoServicos + d.valor_frete + d.outras_despesas);
	if (!itens.length && d.valor_frete > 0) erros.push('Valor do frete: o frete é rateado nos produtos; um orçamento só de serviços não tem frete.');

	// Frete rateado nos itens pelo valor líquido; a diferença de arredondamento fica no último
	let restante = d.valor_frete;
	const base = arred(totalProdutos - descontoProdutos);
	itens.forEach((i, n) => {
		i.frete = n === itens.length - 1 ? arred(restante) : (base > 0 ? arred(d.valor_frete * ((i.bruto - i.desconto) / base)) : 0);
		restante = arred(restante - i.frete);
	});

	// Parcelas
	const parcelasBrutas = Array.isArray(b.parcelas) ? b.parcelas : [];
	if (parcelasBrutas.length > LIMITE_PARCELAS) erros.push(`Até ${LIMITE_PARCELAS} parcelas.`);
	const parcelas = parcelasBrutas.slice(0, LIMITE_PARCELAS).map((p, n) => {
		const vencimento = dataValida(p && p.vencimento);
		const v = Number(p && p.valor);
		if (!vencimento) erros.push(`Parcela ${n + 1}: informe o vencimento.`);
		else if (vencimentos.erro(vencimento, vencimentosGravados)) erros.push(`Parcela ${n + 1}: ${vencimentos.erro(vencimento)}`);
		if (!Number.isFinite(v) || v <= 0) erros.push(`Parcela ${n + 1}: o valor deve ser maior que zero.`);
		return { parcela: n + 1, vencimento, valor: arred(v) };
	});
	if (totalGeral > 0 && !parcelas.length) erros.push('Gere as parcelas do pagamento.');
	const somaParcelas = arred(parcelas.reduce((s, p) => s + p.valor, 0));
	if (parcelas.length && Math.abs(somaParcelas - totalGeral) > 0.009) {
		erros.push(`As parcelas somam ${moedaBr(somaParcelas)}, mas o total do orçamento é ${moedaBr(totalGeral)}. Gere as parcelas de novo ou ajuste os valores.`);
	}
	if (parcelas.length) {
		if (!d.tipo_recebimento) erros.push('Informe o tipo de pagamento das parcelas.');
		else if (!tipos.has(d.tipo_recebimento)) erros.push(`Tipo de pagamento ${d.tipo_recebimento} não encontrado.`);
	}
	d.qtde_parcelas = parcelas.length;

	const nome = (mapa, codigo) => (codigo && mapa.has(codigo) ? `${codigo} - ${String(mapa.get(codigo).nome || '').trim()}` : '');
	const log = {
		empresa: nome(empresas, d.filial), fornecedor: nome(fornecedores, d.fornecedor), comprador: nome(colaboradores, d.comprador),
		solicitante: nome(colaboradores, d.solicitante), setor: nome(setores, d.setor), centro_custo: nome(centros, d.centro_custo),
		status: nome(status, d.status), data_recebimento: dataBr(d.data_recebimento), contato: d.contato,
		numero_pedido_fornecedor: d.numero_pedido_fornecedor, tipo_frete: FRETES[d.tipo_frete], valor_frete: moedaBr(d.valor_frete),
		outras_despesas: moedaBr(d.outras_despesas), forma_pagamento: nome(formas, d.forma_pagamento),
		tipo_recebimento: parcelas.length ? nome(tipos, d.tipo_recebimento) : '', observacoes: d.observacoes,
		...(d.retrabalho_id !== undefined ? { retrabalho: ((await retrabalhoVinculos.resumo(d.retrabalho_id)) || {}).texto || '' } : {}),
		itens: descreverItens(itens.map((i) => ({ produto: i.produto, nome: i.nome, quantidade: i.quantidade, sigla: i.unidade.sigla, unitario: i.unitario, desconto: i.desconto }))),
		servicos: descreverServicos(servicos),
		parcelas: descreverParcelas(parcelas), total_geral: moedaBr(totalGeral),
	};
	return { erros, dados: { ...d, itens, servicos, parcelas, totalProdutos, descontoProdutos, totalServicos, descontoServicos, totalGeral }, log, param };
}

/** Empresa liberada ao usuário e fornecedor da lista do colaborador (mensagem do desktop). */
async function conferirAcesso(req, dados) {
	const erros = [];
	if (dados.filial && !(await regras.filialLiberada(req, dados.filial))) erros.push(`A empresa ${dados.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	if (dados.fornecedor && !(await regras.fornecedorLiberado(req, dados.fornecedor))) erros.push(regras.MENSAGEM_FORNECEDOR);
	return erros;
}

function descreverItens(itens) {
	return itens.map((i) => `${qtdBr(i.quantidade)} ${i.sigla} ${i.produto} - ${i.nome} a ${moedaBr(i.unitario)}${numero(i.desconto) ? ` (desc. ${moedaBr(i.desconto)})` : ''}`).join('; ');
}

function descreverServicos(servicos) {
	return (servicos || []).map((i) => `${qtdBr(i.quantidade)} ${i.servico} - ${i.nome || i.descricao || ''} a ${moedaBr(i.unitario)}${numero(i.desconto) ? ` (desc. ${moedaBr(i.desconto)})` : ''}${i.aprovado === 'R' ? ' [reprovado]' : ''}`).join('; ');
}

function descreverParcelas(parcelas) {
	return parcelas.map((p) => `${p.parcela}ª ${dataBr(p.vencimento)} ${moedaBr(p.valor)}`).join('; ');
}

/** Orçamento gravado no formato do log (para o "antes" da alteração). */
async function orcamentoParaLog(codigo, transaction, visivel = '') {
	const [c] = await consultar(`
		SELECT c.FILIAL, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa, c.FORNECEDOR, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor, c.COMPRADOR, ${nomeColaborador('v')} AS comprador,
		       c.SOLICITANTE, ${nomeColaborador('s')} AS solicitante, c.SETOR, se.NOME AS setor, c.DEPART, cc.NOME AS centro_custo,
		       c.status, st.DESCRICAO AS status_nome, DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d') AS data_recebimento, TRIM(c.CONTATO) AS contato,
		       TRIM(c.NUMERO_PEDIDO_FORNECEDOR) AS numero_pedido_fornecedor, c.FRETE AS tipo_frete, c.VALOR_FRETE AS valor_frete,
		       c.OUTRAS_DESPESAS AS outras_despesas, c.FORMA_PAGAMENTO, fp.DESCRICAO AS forma_pagamento,
		       CONVERT(c.OBSERVACOES USING latin1) AS observacoes, c.TOTAL_GERAL AS total_geral, c.SITUACAO AS situacao,
		       c.RETRABALHO_ID AS retrabalho_id, ${retrabalhoVinculos.SQL.texto('c')} AS retrabalho_texto
		  FROM ${P()}_principal.cad_comp c
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
		  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
		  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR
		  LEFT JOIN ${P()}_publico.cad_vend s ON s.CODIGO = c.SOLICITANTE AND c.SOLICITANTE > 0
		  LEFT JOIN ${P()}_principal.setores se ON se.CODIGO = c.SETOR AND c.SETOR > 0
		  LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = c.DEPART AND c.DEPART > 0
		  LEFT JOIN ${P()}_publico.cad_status st ON st.CODIGO = c.status
		  LEFT JOIN ${P()}_publico.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
		 WHERE c.CODIGO = :codigo${visivel} FOR UPDATE`, { codigo }, transaction);
	if (!c) return null;
	const itens = await consultar(`
		SELECT p.PRODUTO AS produto, TRIM(d.DESCRICAO) AS nome, p.QUANTIDADE AS quantidade, TRIM(p.UNIDADE) AS sigla, p.UNITARIO AS unitario, p.DESCONTO AS desconto
		  FROM ${P()}_principal.pro_comp p LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
		 WHERE p.ORDEM = :codigo ORDER BY p.SEQUENCIA`, { codigo }, transaction);
	const servicos = await servicosDoOrcamento(codigo, transaction);
	const parcelas = await consultar(`
		SELECT p.PARCELA AS parcela, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, p.VALOR AS valor, p.TIPO_RECEB AS tipo, r.NOME AS tipo_nome
		  FROM ${P()}_principal.par_comp p LEFT JOIN ${P()}_financeiro.tip_rece r ON r.CODIGO = p.TIPO_RECEB
		 WHERE p.ORDEM = :codigo ORDER BY p.PARCELA`, { codigo }, transaction);
	const nome = (cod, texto) => (Number(cod) > 0 ? `${cod} - ${String(texto || '').trim()}` : '');
	return {
		situacao: c.situacao,
		servicos,
		log: {
			empresa: nome(c.FILIAL, c.empresa), fornecedor: nome(c.FORNECEDOR, c.fornecedor), comprador: nome(c.COMPRADOR, c.comprador),
			solicitante: nome(c.SOLICITANTE, c.solicitante), setor: nome(c.SETOR, c.setor), centro_custo: nome(c.DEPART, c.centro_custo),
			status: nome(c.status, c.status_nome), data_recebimento: dataBr(c.data_recebimento), contato: c.contato || '',
			numero_pedido_fornecedor: c.numero_pedido_fornecedor || '', tipo_frete: FRETES[c.tipo_frete] || c.tipo_frete,
			valor_frete: moedaBr(c.valor_frete), outras_despesas: moedaBr(c.outras_despesas), forma_pagamento: nome(c.FORMA_PAGAMENTO, c.forma_pagamento),
			tipo_recebimento: parcelas.length ? nome(parcelas[0].tipo, parcelas[0].tipo_nome) : '',
			observacoes: String(c.observacoes || '').replace(/\0/g, '').trim(),
			retrabalho: c.retrabalho_texto || '',
			itens: descreverItens(itens), servicos: descreverServicos(servicos.map((x) => ({ ...x, nome: x.descricao }))),
			parcelas: descreverParcelas(parcelas), total_geral: moedaBr(c.total_geral),
		},
	};
}

/** Campos fiscais do item copiados da última compra do produto (como o desktop sugere), ou os padrões. */
async function fiscaisDosProdutos(produtos, transaction) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`
		SELECT p.PRODUTO AS produto, p.CST_IPI AS cst_ipi, p.TIPO_TRIBUT_IPI AS tipo_ipi, p.REGRA_IPI AS regra_ipi, p.CST AS cst
		  FROM ${P()}_principal.pro_comp p
		  JOIN (SELECT PRODUTO, MAX(CODIGO) AS ultimo FROM ${P()}_principal.pro_comp WHERE PRODUTO IN (:produtos) GROUP BY PRODUTO) u ON u.ultimo = p.CODIGO`,
		{ produtos }, transaction);
	return new Map(linhas.map((l) => [Number(l.produto), l]));
}

async function gravarItensEParcelas(codigo, d, transaction) {
	const fiscais = await fiscaisDosProdutos([...new Set(d.itens.map((i) => i.produto))], transaction);
	let sequencia = 0;
	for (const i of d.itens) {
		const f = fiscais.get(i.produto) || {};
		await db_principal.query(`
			INSERT INTO ${P()}_principal.pro_comp
			       (ORDEM, SEQUENCIA, PRODUTO, GRADE, UNIDADE, ITEM_UNID, FATOR_VAL, FATOR_QTDE, QUANTIDADE, UNITARIO, DESCONTO,
			        CST_IPI, TIPO_TRIBUT_IPI, REGRA_IPI, CST, CUSTO_MEDIO, ULT_CUSTO, FRETE, COMPLEMENTO)
			VALUES (:codigo, :sequencia, :produto, 0, :sigla, :item, :fatorVal, :fatorQtde, :quantidade, :unitario, :desconto,
			        :cstIpi, :tipoIpi, :regraIpi, :cst, :custoMedio, :ultCusto, :frete, :complemento)`, {
			replacements: {
				codigo, sequencia: ++sequencia, produto: i.produto, sigla: String(i.unidade.sigla || 'UND').slice(0, 3), item: i.unidade.item,
				fatorVal: i.unidade.fator_val || 1, fatorQtde: i.unidade.fator_qtde || 1, quantidade: i.quantidade, unitario: i.unitario,
				desconto: i.desconto, cstIpi: f.cst_ipi || '', tipoIpi: f.tipo_ipi || 'A', regraIpi: Number(f.regra_ipi) || 0, cst: f.cst || '',
				custoMedio: i.custo_medio, ultCusto: i.ult_custo, frete: i.frete || 0, complemento: i.complemento,
			},
			transaction,
		});
	}
	// Serviços como o CadOrdemCompras.pas grava (ORDEM, SEQUENCIA, SERVICO, QUANTIDADE, UNITARIO, DESCONTO, APROVADO); QTDE_MOV e
	// QTDE_FATURADA nascem zeradas (a entrada da nota do desktop soma) e COBRAR_PROX fica no padrão 'N' (campo sem uso no desktop)
	let seqServico = 0;
	for (const sv of d.servicos || []) {
		await db_principal.query(`
			INSERT INTO ${P()}_principal.ser_comp (ORDEM, SEQUENCIA, SERVICO, QUANTIDADE, QTDE_MOV, QTDE_FATURADA, UNITARIO, DESCONTO, APROVADO, COBRAR_PROX)
			VALUES (:codigo, :sequencia, :servico, :quantidade, 0, 0, :unitario, :desconto, :aprovado, 'N')`,
		{ replacements: { codigo, sequencia: ++seqServico, servico: sv.servico, quantidade: sv.quantidade, unitario: sv.unitario, desconto: sv.desconto, aprovado: sv.aprovado }, transaction });
	}
	for (const p of d.parcelas) {
		await db_principal.query(`
			INSERT INTO ${P()}_principal.par_comp (ORDEM, PARCELA, VALOR, VENCIMENTO, TIPO_RECEB)
			VALUES (:codigo, :parcela, :valor, :vencimento, :tipo)`,
			{ replacements: { codigo, parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo: d.tipo_recebimento }, transaction });
	}
}

// Colunas do cabeçalho gravadas na inclusão e na alteração (observações em latin1, como o desktop lê o BLOB)
function colunasCabecalho(d) {
	return {
		FILIAL: d.filial, FORNECEDOR: d.fornecedor, COMPRADOR: d.comprador, SOLICITANTE: d.solicitante, SETOR: d.setor, DEPART: d.centro_custo,
		status: d.status, FORMA_PAGAMENTO: d.forma_pagamento, QTDE_PGTO: d.qtde_parcelas, PRIMEIRO_PGTO: d.primeiro_pgto,
		INTERVALO_PGTO: d.intervalo_pgto, DATA_RECEB: d.data_recebimento || '0000-00-00', CONTATO: d.contato,
		NUMERO_PEDIDO_FORNECEDOR: d.numero_pedido_fornecedor, FRETE: d.tipo_frete, VALOR_FRETE: d.valor_frete,
		OUTRAS_DESPESAS: d.outras_despesas, TOTAL_PRODUTOS: d.totalProdutos, DESC_PROD: d.descontoProdutos,
		TOTAL_SERVICOS: d.totalServicos || 0, DESC_SERV: d.descontoServicos || 0, TOTAL_GERAL: d.totalGeral,
		OBSERVACOES: Buffer.from(d.observacoes, 'latin1'),
		...(d.retrabalho_id !== undefined ? { RETRABALHO_ID: d.retrabalho_id } : {}),
	};
}

function responderErros(res, erros) {
	return res.status(422).json({
		message: `Revise o orçamento:<ul class="text-left mb-0">${erros.map((e) => `<li>${e.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</li>`).join('')}</ul>`,
		erros,
	});
}

/**
 * Inclusão de orçamento em duas etapas, para outras rotinas gravarem pelo mesmo caminho do cadastro (ex.: geração
 * pela cotação de compra, controllers/compra/cotacao_compra_acoes.js):
 *   preparar(req, corpo)                    valida como o POST (montarOrcamento + empresa/fornecedor liberados)
 *   gravar(preparado, usuario, transaction) grava cad_comp, pro_comp e par_comp na transação de quem chama e
 *                                           devolve o número gerado pelo banco (INSERT, sem "último do dia")
 */
async function prepararInclusao(req, corpo, opcoes = {}) {
	// opcoes.unitarioZero: aceita unitário zerado mesmo com UNIT_ZERADO = N (orçamentos gerados pela Necessidade de compra,
	// que nascem sem preço para o comprador negociar; decisão de 12/11/2026). Nunca vem do corpo da requisição.
	const preparado = await montarOrcamento(corpo, { ...opcoes, req });
	preparado.erros.push(...(await conferirAcesso(req, preparado.dados)));
	return preparado;
}

async function gravarInclusao({ dados, param }, usuario, transaction) {
	const colunas = { ...colunasCabecalho(dados), DATA_CADASTRO: agora().data, SITUACAO: 'EA', OBSERVACOES2: Buffer.alloc(0), DIA_INTERVALO: 'I' };
	// APROVAR_ORCAMENTO_COMPRA_AUTOMA: o orçamento já nasce aprovado (em aberto, com data e usuário da aprovação)
	if (param.aprovar_automatico) Object.assign(colunas, { DATA_APROVACAO: agora().dataHora, USUARIO_APROVACAO_ID: Number(usuario) || 0 });
	const nomes = Object.keys(colunas);
	const [id] = await db_principal.query(
		`INSERT INTO ${P()}_principal.cad_comp (${nomes.join(', ')}) VALUES (${nomes.map((n) => `:${n}`).join(', ')})`,
		{ replacements: colunas, transaction, type: QueryTypes.INSERT });
	await gravarItensEParcelas(id, dados, transaction);
	return id;
}

module.exports.inclusao = { preparar: prepararInclusao, gravar: gravarInclusao, LOG: LOG_CADASTRO };
module.exports.interno = { montarOrcamento, validarServicos, servicosDoOrcamento, colunasCabecalho };

/** POST /orcamentos_compra — novo orçamento em aberto (027.02). */
module.exports.criar = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.novo.codigo, req.userId))) return semPermissao(res, 'incluir orçamentos de compra', PERMISSAO.novo);
		const preparado = await prepararInclusao(req, req.body);
		const { erros, log, param } = preparado;
		if (erros.length) return responderErros(res, erros);

		const codigo = await db_principal.transaction((transaction) => gravarInclusao(preparado, req.userId, transaction));

		await auditoria.registrar(req, { ...LOG_CADASTRO, registroId: codigo, acao: 'I', depois: log });
		res.status(201).json({ message: `Orçamento de compra ${codigo} incluído${param.aprovar_automatico ? ' e aprovado (parâmetro do sistema)' : ''}.`, codigo });
	} catch (erro) {
		console.error('Erro ao incluir orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao incluir o orçamento de compra. Nada foi gravado.' });
	}
};

/** PUT /orcamentos_compra/:id — altera um orçamento em aberto (027.03); itens e parcelas são regravados. */
module.exports.alterar = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.alterar.codigo, req.userId))) return semPermissao(res, 'alterar orçamentos de compra', PERMISSAO.alterar);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		// Serviços gravados: sem `servicos` no corpo (tela ou aplicativo antigos), os do orçamento continuam como estão,
		// nos totais e nas parcelas — antes a alteração recalculava o total sem eles e deixava TOTAL_SERVICOS antigo
		const servicosAtuais = codigo ? await servicosDoOrcamento(codigo) : [];
		const corpo = { ...(req.body || {}), _servicos_atuais: servicosAtuais.map((x) => x.servico) };
		if (!Array.isArray(corpo.servicos)) corpo.servicos = servicosAtuais.map(({ servico, quantidade, unitario, desconto, aprovado }) => ({ servico, quantidade, unitario, desconto, aprovado }));
		const [gravado] = codigo ? await consultar(`SELECT RETRABALHO_ID AS retrabalho FROM ${P()}_principal.cad_comp WHERE CODIGO = :codigo`, { codigo }) : [];
		// Parcela que já estava no orçamento com vencimento antigo continua aceita; a consulta só roda quando há uma fora da faixa
		const vencimentosGravados = codigo && Array.isArray(corpo.parcelas) && corpo.parcelas.some((p) => vencimentos.erro(p && p.vencimento))
			? (await consultar(`SELECT DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') AS vencimento FROM ${P()}_principal.par_comp WHERE ORDEM = :codigo`, { codigo })).map((g) => g.vencimento) : [];
		const { erros, dados, log } = await montarOrcamento(corpo, { req, retrabalhoAtual: gravado && gravado.retrabalho, vencimentosGravados });
		erros.push(...(await conferirAcesso(req, dados)));
		if (erros.length) return responderErros(res, erros);

		const colunas = colunasCabecalho(dados);
		let antes = null;
		const visivel = await regras.visibilidade(req, 'c');
		const resultado = await db_principal.transaction(async (transaction) => {
			const atual = codigo ? await orcamentoParaLog(codigo, transaction, visivel) : null;
			if (!atual) return { status: 404, message: 'Orçamento de compra não encontrado.' };
			if (atual.situacao !== 'EA') {
				return { status: 409, message: `O orçamento ${codigo} não está mais em aberto (situação: ${SITUACOES[atual.situacao] || atual.situacao}) e não pode ser alterado.` };
			}
			antes = atual.log;
			if (log.retrabalho === undefined) log.retrabalho = antes.retrabalho;
			await db_principal.query(
				`UPDATE ${P()}_principal.cad_comp SET ${Object.keys(colunas).map((n) => `${n} = :${n}`).join(', ')} WHERE CODIGO = :codigo AND SITUACAO = 'EA'`,
				{ replacements: { ...colunas, codigo }, transaction });
			// Lotes da separação do pedido saem com os itens, como CadOrdemCompras.btnGravarClick do desktop (2113-2134)
			await estoque.lotesPedidoCompra({ ordem: codigo, acao: 'alterar' }, { transaction, req });
			await db_principal.query(`DELETE FROM ${P()}_principal.pro_comp WHERE ORDEM = :codigo`, { replacements: { codigo }, transaction });
			await db_principal.query(`DELETE FROM ${P()}_principal.ser_comp WHERE ORDEM = :codigo`, { replacements: { codigo }, transaction });
			await db_principal.query(`DELETE FROM ${P()}_principal.par_comp WHERE ORDEM = :codigo`, { replacements: { codigo }, transaction });
			await gravarItensEParcelas(codigo, dados, transaction);
			// Rateio do orçamento (Mais ações > Ratear): valor ou parcelas mudaram, refaz pelos percentuais e avisa
			return { status: 200, rateio: await rateioCompra.recalcular(transaction, codigo, req.userId) };
		});
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });

		const refeito = resultado.rateio;
		if (refeito) { antes.rateio = refeito.antes; log.rateio = refeito.depois; }
		await auditoria.registrar(req, { ...LOG_CADASTRO, registroId: codigo, acao: 'A', antes, depois: log });
		let avisoRateio = '';
		if (refeito) {
			avisoRateio = refeito.removido
				? 'O rateio foi removido, porque o orçamento ficou sem parcelas.'
				: 'O valor ou as parcelas mudaram, e o rateio foi recalculado com os mesmos percentuais. Confira em Mais ações > Ratear.';
		}
		res.json({ message: `Orçamento de compra ${codigo} alterado.`, codigo, ...(avisoRateio ? { aviso_rateio: avisoRateio } : {}) });
	} catch (erro) {
		console.error('Erro ao alterar orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao alterar o orçamento de compra. Nada foi gravado.' });
	}
};
