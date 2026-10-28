const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');

/*
 * Aprovação de orçamentos de compra (aplicativo). Tabelas do SAX desktop: cad_comp (cabeçalho), pro_comp
 * (itens, ORDEM = cad_comp.CODIGO), par_comp (parcelas). Contrato em docs/aprovacao_orcamentos_compra.md.
 *
 * Histórico de compras de cada produto: notas fiscais de entrada de fornecedores (cad_nf + mvto_produtos
 * tipo F, transação de entrada), pela data de emissão — a mesma base do relatório de análise usado pelo
 * cliente. Giro: compras e saídas do estoque (notas, requisições e baixas; transferências entre setores
 * ficam de fora) nos últimos 180 dias e o estoque atual.
 */

const P = () => process.env.DB_PREFIX;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });

const DIAS_GIRO = 180;
const COMPRAS_ANTERIORES = 5;

// Parâmetros > Colaboradores > Configurar Permissões > Venda e Faturamento > Compra > 027 - Orçamentos
const PERMISSAO = {
	consultar: { codigo: '027.01', nome: 'Consultar' },
	aprovar: { codigo: '027.10', nome: 'Aprovar' },
	reprovar: { codigo: '027.07', nome: 'Reprovar' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 027 - Orçamentos';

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

/**
 * GET /orcamentos_compra?situacao=EA&filial=&texto=&offset=&limit=
 * Lista os orçamentos (padrão: em aberto, os mais antigos primeiro), com fornecedor, comprador e totais.
 */
module.exports.index = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId))) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);

		const situacao = SITUACOES[String(req.query.situacao || 'EA').toUpperCase()] ? String(req.query.situacao || 'EA').toUpperCase() : 'EA';
		const filtros = ['c.SITUACAO = :situacao'];
		const valores = { situacao };
		const filial = parseInt(req.query.filial, 10);
		if (filial > 0) { filtros.push('c.FILIAL = :filial'); valores.filial = filial; }
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			valores.texto = `%${texto}%`;
			const porCodigo = /^\d+$/.test(texto) ? ' OR c.CODIGO = :codigoTexto' : '';
			if (porCodigo) valores.codigoTexto = Number(texto);
			filtros.push(`(f.RAZAO_SOCIAL LIKE :texto OR f.NOME_FANTASIA LIKE :texto OR v.NOME LIKE :texto OR v.APELIDO LIKE :texto${porCodigo})`);
		}
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const onde = filtros.join(' AND ');
		const juncoes = `
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR`;

		const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${P()}_principal.cad_comp c ${juncoes} WHERE ${onde}`, valores);
		const linhas = await consultar(`
			SELECT c.CODIGO AS codigo, c.FILIAL AS filial, e.NOME_REDUZ AS empresa, c.SITUACAO AS situacao,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro, c.TOTAL_PRODUTOS AS total_produtos,
			       c.TOTAL_GERAL AS total_geral, c.FORNECEDOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome,
			       TRIM(f.RAZAO_SOCIAL) AS fornecedor_razao_social, TRIM(f.CIDADE) AS fornecedor_cidade, TRIM(f.ESTADO) AS fornecedor_uf,
			       c.COMPRADOR AS comprador_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS comprador_nome,
			       (SELECT COUNT(*) FROM ${P()}_principal.pro_comp p WHERE p.ORDEM = c.CODIGO) AS itens
			  FROM ${P()}_principal.cad_comp c ${juncoes}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			 WHERE ${onde}
			 ORDER BY c.DATA_CADASTRO ASC, c.CODIGO ASC
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		res.json({
			total: Number(total),
			data: linhas.map((l) => ({
				...l,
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
	};
}

/** Compras (notas de entrada de fornecedor) dos produtos, da mais recente para a mais antiga. */
async function comprasDosProdutos(produtos) {
	if (!produtos.length) return new Map();
	const linhas = await consultar(`
		SELECT m.PRODUTO AS produto, n.CODIGO AS nota_codigo, n.NUMERO_NF AS numero_nf,
		       DATE_FORMAT(IF(n.DATA_EMISSAO > '1900-01-01', n.DATA_EMISSAO, n.DATA_SAIDA_ENTRADA), '%Y-%m-%d') AS data,
		       n.CODIGO_CLI_FOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome,
		       m.UNIDADE AS unidade, m.QUANTIDADE AS quantidade, m.VALOR_UNITARIO AS unitario, m.VALOR_DESCONTO AS desconto, m.TOTAL AS total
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
			nota_codigo: l.nota_codigo, numero_nf: String(l.numero_nf ?? ''), data: l.data, fornecedor_codigo: l.fornecedor_codigo,
			fornecedor_nome: l.fornecedor_nome || '', unidade: (l.unidade || '').trim(), quantidade: numero(l.quantidade),
			unitario: arred(l.unitario, 4), desconto: arred(l.desconto), total: arred(l.total),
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
		`SELECT PRODUTO AS produto, SUM(ESTOQUE) AS estoque FROM ${P()}_principal.prod_setor WHERE PRODUTO IN (:produtos) GROUP BY PRODUTO`, { produtos });
	return new Map(linhas.map((l) => [Number(l.produto), numero(l.estoque)]));
}

/** Giro de compra nos últimos 180 dias, comparado com a quantidade deste pedido. */
function giroDoProduto(compras, quantidadePedido, hoje, desde, saidas, estoque) {
	const periodo = compras.filter((c) => c.data >= desde).slice().reverse(); // mais antiga primeiro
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
		saidas: saidas ? saidas.quantidade : 0,
		estoque_atual: estoque ?? null,
	};
}

/** GET /orcamentos_compra/:id — cabeçalho, fornecedor, parcelas e itens com a comparação e o giro. */
module.exports.read = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar.codigo, req.userId))) return semPermissao(res, 'consultar orçamentos de compra', PERMISSAO.consultar);
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [orc] = codigo ? await consultar(`
			SELECT c.CODIGO AS codigo, c.FILIAL AS filial, e.NOME_REDUZ AS empresa, c.SITUACAO AS situacao,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro,
			       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) AS data_recebimento,
			       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) AS data_pedido,
			       DATE_FORMAT(c.DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao,
			       c.TOTAL_PRODUTOS AS total_produtos, c.TOTAL_SERVICOS AS total_servicos, c.DESC_PROD AS desconto_produtos,
			       c.VALOR_FRETE AS frete, c.OUTRAS_DESPESAS AS outras_despesas, c.TOTAL_IPI AS ipi, c.TOTAL_ICMS_ST AS icms_st,
			       c.TOTAL_GERAL AS total_geral, c.FRETE AS tipo_frete, c.CONTATO AS contato,
			       CONVERT(c.OBSERVACOES USING latin1) AS observacoes,
			       c.FORNECEDOR AS fornecedor_codigo, ${SQL_NOME_FORNECEDOR('f')} AS fornecedor_nome, TRIM(f.RAZAO_SOCIAL) AS fornecedor_razao_social,
			       TRIM(f.CNPJ) AS fornecedor_documento, TRIM(f.CIDADE) AS fornecedor_cidade, TRIM(f.ESTADO) AS fornecedor_uf,
			       TRIM(f.TELEFONE) AS fornecedor_telefone, TRIM(f.CELULAR) AS fornecedor_celular, TRIM(f.email) AS fornecedor_email,
			       c.COMPRADOR AS comprador_codigo, COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) AS comprador_nome,
			       c.SOLICITANTE AS solicitante_codigo, COALESCE(NULLIF(TRIM(s.NOME), ''), s.APELIDO) AS solicitante_nome,
			       fp.DESCRICAO AS forma_pagamento, COALESCE(NULLIF(TRIM(a.NOME), ''), a.APELIDO) AS aprovador_nome
			  FROM ${P()}_principal.cad_comp c
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = c.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR
			  LEFT JOIN ${P()}_publico.cad_vend s ON s.CODIGO = c.SOLICITANTE AND c.SOLICITANTE > 0
			  LEFT JOIN ${P()}_publico.cad_vend a ON a.CODIGO = c.USUARIO_APROVACAO_ID AND c.USUARIO_APROVACAO_ID > 0
			  LEFT JOIN ${P()}_publico.cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO AND c.FORMA_PAGAMENTO > 0
			 WHERE c.CODIGO = :codigo`, { codigo }) : [];
		if (!orc) return res.status(404).json({ message: 'Orçamento de compra não encontrado.' });

		const itensBrutos = await consultar(`
			SELECT p.SEQUENCIA AS sequencia, p.PRODUTO AS produto_codigo, TRIM(d.DESCRICAO) AS descricao, TRIM(p.UNIDADE) AS unidade,
			       p.QUANTIDADE AS quantidade, p.UNITARIO AS unitario, p.DESCONTO AS desconto, TRIM(p.COMPLEMENTO) AS complemento
			  FROM ${P()}_principal.pro_comp p
			  LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
			 WHERE p.ORDEM = :codigo
			 ORDER BY p.SEQUENCIA`, { codigo });
		const parcelas = await consultar(`
			SELECT p.PARCELA AS parcela, p.VALOR AS valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, r.NOME AS tipo_recebimento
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
		const [compras, saidas, estoques] = await Promise.all([comprasDosProdutos(produtos), saidasDosProdutos(produtos, desde), estoqueDosProdutos(produtos)]);

		const itens = itensBrutos.map((i) => {
			const quantidade = numero(i.quantidade);
			const unitario = arred(i.unitario, 4);
			const desconto = arred(i.desconto);
			const historico = compras.get(Number(i.produto_codigo)) || [];
			const ultima = historico[0] || null;
			return {
				sequencia: i.sequencia, produto_codigo: i.produto_codigo, descricao: i.descricao || `Produto ${i.produto_codigo}`,
				complemento: i.complemento || '', unidade: i.unidade || '', quantidade, unitario, desconto,
				total: arred(quantidade * numero(i.unitario) - desconto),
				ultima_compra: ultima ? {
					...ultima,
					dias: diasEntre(ultima.data, hoje),
					variacao_preco: variacao(unitario, ultima.unitario),
					fornecedor_diferente: Number(ultima.fornecedor_codigo) !== Number(orc.fornecedor_codigo),
				} : null,
				compras_anteriores: historico.slice(1, 1 + COMPRAS_ANTERIORES),
				giro: giroDoProduto(historico, quantidade, hoje, desde, saidas.get(Number(i.produto_codigo)), estoques.get(Number(i.produto_codigo))),
			};
		});

		res.json({
			...orc,
			situacao_nome: SITUACOES[orc.situacao] || orc.situacao,
			observacoes: String(orc.observacoes || '').replace(/\0/g, '').trim(),
			total_produtos: numero(orc.total_produtos), total_servicos: numero(orc.total_servicos), desconto_produtos: numero(orc.desconto_produtos),
			frete: numero(orc.frete), outras_despesas: numero(orc.outras_despesas), ipi: numero(orc.ipi), icms_st: numero(orc.icms_st),
			total_geral: numero(orc.total_geral),
			parcelas: parcelas.map((p) => ({ ...p, valor: numero(p.valor) })),
			observacoes_adicionais: observacoes,
			itens,
			giro_dias: DIAS_GIRO,
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro ao consultar orçamento de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar o orçamento de compra.' });
	}
};

/** Lê o orçamento travado na transação; só orçamento em aberto pode ser aprovado ou reprovado. */
async function orcamentoEmAberto(codigo, transaction) {
	const [orc] = await consultar(
		`SELECT CODIGO AS codigo, SITUACAO AS situacao, DATE_FORMAT(DATA_PEDIDO, '%Y-%m-%d') AS data_pedido,
		        DATE_FORMAT(DATA_APROVACAO, '%Y-%m-%d %H:%i:%s') AS data_aprovacao, USUARIO_APROVACAO_ID AS usuario_aprovacao
		   FROM ${P()}_principal.cad_comp WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
	return orc || null;
}

async function nomeUsuario(codigo) {
	const [u] = await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) AS nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :codigo`, { codigo });
	return (u && u.nome) || `usuário ${codigo}`;
}

async function decidir(req, res, { aprovar }) {
	const permissao = aprovar ? PERMISSAO.aprovar : PERMISSAO.reprovar;
	if (!(await helper.verificarPermissao(permissao.codigo, req.userId))) {
		return semPermissao(res, aprovar ? 'aprovar orçamentos de compra' : 'reprovar orçamentos de compra', permissao);
	}
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const motivo = String((req.body && req.body.motivo) || '').trim();
	if (!aprovar && !motivo) return res.status(422).json({ message: 'Informe o motivo da reprovação.', erros: ['Informe o motivo da reprovação.'] });
	if (motivo.length > 500) return res.status(422).json({ message: 'O motivo deve ter até 500 caracteres.', erros: ['O motivo deve ter até 500 caracteres.'] });

	const quando = agora();
	const usuario = Number(req.userId) || 0;
	let antes = null;
	const resultado = await db_principal.transaction(async (transaction) => {
		const orc = codigo ? await orcamentoEmAberto(codigo, transaction) : null;
		if (!orc) return { status: 404, message: 'Orçamento de compra não encontrado.' };
		if (orc.situacao !== 'EA') {
			return { status: 409, message: `O orçamento ${codigo} não está mais em aberto (situação: ${SITUACOES[orc.situacao] || orc.situacao}). Atualize a lista.` };
		}
		antes = orc;
		// Mesmas colunas que o SAX desktop grava ao aprovar (AI) ou reprovar (RE)
		await db_principal.query(`
			UPDATE ${P()}_principal.cad_comp
			   SET SITUACAO = :situacao, DATA_APROVACAO = :dataHora, USUARIO_APROVACAO_ID = :usuario
			       ${aprovar ? ', DATA_PEDIDO = :data' : ''}
			 WHERE CODIGO = :codigo AND SITUACAO = 'EA'`,
			{ replacements: { situacao: aprovar ? 'AI' : 'RE', dataHora: quando.dataHora, usuario, data: quando.data, codigo }, transaction });
		const texto = `${aprovar ? 'Aprovado' : 'Reprovado'} pelo aplicativo${motivo ? `: ${motivo}` : '.'}`.slice(0, 600);
		await db_principal.query(`
			INSERT INTO ${P()}_principal.observacao_compras (ORCAMENTO_ID, USUARIO_ID, DATA_CADASTRO, HORA_CADASTRO, OBSERVACAO)
			VALUES (:codigo, :usuario, :data, :hora, :texto)`,
			{ replacements: { codigo, usuario, data: quando.data, hora: quando.hora, texto }, transaction });
		return { status: 200 };
	});
	if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });

	const quem = await nomeUsuario(usuario);
	await auditoria.registrar(req, {
		...LOG, registroId: codigo, acao: 'A',
		antes: { situacao: SITUACOES.EA, data_pedido: antes.data_pedido > '1900-01-01' ? antes.data_pedido : '', data_aprovacao: antes.data_aprovacao || '', aprovado_por: '' },
		depois: {
			situacao: aprovar ? SITUACOES.AI : SITUACOES.RE, data_pedido: aprovar ? quando.data : (antes.data_pedido > '1900-01-01' ? antes.data_pedido : ''),
			data_aprovacao: quando.dataHora, aprovado_por: quem, motivo,
		},
		descricao: `nº ${codigo} ${aprovar ? 'aprovado' : 'reprovado'} pelo aplicativo`,
	});
	res.json({ message: `Orçamento ${codigo} ${aprovar ? 'aprovado' : 'reprovado'}.`, codigo, situacao: aprovar ? 'AI' : 'RE' });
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
