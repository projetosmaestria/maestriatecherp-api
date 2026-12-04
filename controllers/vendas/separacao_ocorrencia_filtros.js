const { QueryTypes } = require('sequelize');
const db_xlog = require('../../databases/sq_xlog');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { TIPOS, RESULTADOS, TIPOS_PEDIDO } = require('../../services/vendas/separacao_ocorrencia_resumo');

/*
 * Filtro avançado e colunas da grid de Vendas > Relatórios gerenciais > Ocorrências da separação
 * (controllers/vendas/separacao_ocorrencia.js). A listagem é SQL sobre xlog.separacao_ocorrencia (apelido "oc")
 * com produto (p), colaborador (v), pedido de venda (o) e cliente (c), pedido de compra (cc) e fornecedor (f),
 * empresa (e) e sessão (s).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no log.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => db_xlog.query(sql, { type: QueryTypes.SELECT, replacements });

/** Campos do filtro avançado. */
function campos() {
	return {
		// Ocorrência
		data_hora: { rotulo: 'Data da ocorrência', grupo: 'Ocorrência', tipo: 'data', sql: 'DATE(oc.DATA_HORA)' },
		tipo: { rotulo: 'Tipo de ocorrência', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'oc.TIPO' },
		codigo_lido: { rotulo: 'Código lido', grupo: 'Ocorrência', tipo: 'texto', sql: 'oc.CODIGO_LIDO' },
		mensagem: { rotulo: 'Mensagem mostrada ao operador', grupo: 'Ocorrência', tipo: 'texto', sql: 'oc.MENSAGEM' },
		fora_pedido: {
			rotulo: 'Item fora do pedido', grupo: 'Ocorrência', tipo: 'sn', sql: "IF(oc.SEQUENCIA = 0, 'S', 'N')",
			ajuda: 'Leituras que não correspondem a nenhum item do pedido (inclui código não encontrado).',
		},
		qtde_pedido: { rotulo: 'Quantidade do item no pedido', grupo: 'Ocorrência', tipo: 'numero', sql: 'oc.QTDE_PEDIDO' },
		qtde_separada: { rotulo: 'Quantidade já separada', grupo: 'Ocorrência', tipo: 'numero', sql: 'oc.QTDE_SEPARADA' },
		fator_qtde: { rotulo: 'Fator da embalagem lida', grupo: 'Ocorrência', tipo: 'numero', sql: 'oc.FATOR_QTDE' },
		estacao: { rotulo: 'Computador (estação)', grupo: 'Ocorrência', tipo: 'texto', sql: 'oc.ESTACAO' },

		// Produto
		produto: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', sql: 'oc.PRODUTO' },
		produto_descricao: { rotulo: 'Descrição do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
		produto_referencia: { rotulo: 'Referência do produto', grupo: 'Produto', tipo: 'texto', sql: 'p.REFERENCIA' },
		produto_ativo: { rotulo: 'Produto ativo', grupo: 'Produto', tipo: 'sn', sql: "IF(p.ATIVO = 'N', 'N', IF(p.CODIGO IS NULL, 'N', 'S'))" },

		// Colaborador
		usuario: { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'lista', sql: 'oc.USUARIO_ID' },

		// Pedido
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Pedido', tipo: 'lista', valorTexto: true, sql: 'oc.TIPO_PEDIDO' },
		orcamento: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'numero', sql: 'oc.ORCAMENTO' },
		cliente: { rotulo: 'Cliente ou fornecedor', grupo: 'Pedido', tipo: 'texto', sql: "COALESCE(c.NOME, NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)" },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'lista', sql: 'oc.EMPRESA_ID' },

		// Sessão
		resultado: { rotulo: 'Resultado da separação', grupo: 'Sessão de separação', tipo: 'lista', valorTexto: true, sql: "COALESCE(s.RESULTADO, '')" },
		sessao_ocorrencias: { rotulo: 'Ocorrências na mesma separação', grupo: 'Sessão de separação', tipo: 'numero', sql: 'COALESCE(s.OCORRENCIAS, 0)' },
		versao_app: { rotulo: 'Versão do MaestriaTech Separação', grupo: 'Sessão de separação', tipo: 'texto', sql: "COALESCE(s.VERSAO_APP, '')" },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): datahora, ocorrencia, produto, colaborador e pedido.
 * Todas vêm na listagem base (dado); `ordem` é o campo de ordenação aceito pela API.
 */
function colunas() {
	return {
		data_hora: { rotulo: 'Data/hora', grupo: 'Ocorrência', tipo: 'datahora', padrao: true, dado: 'data_hora', ordem: 'data_hora' },
		tipo: { rotulo: 'Ocorrência', grupo: 'Ocorrência', tipo: 'ocorrencia', fixa: true, padrao: true, dado: 'tipo', ordem: 'tipo' },
		produto: { rotulo: 'Produto / código lido', grupo: 'Produto', tipo: 'produto', padrao: true, dado: 'produto_descricao', ordem: 'produto_descricao' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Colaborador', tipo: 'colaborador', padrao: true, dado: 'colaborador', ordem: 'colaborador' },
		orcamento: { rotulo: 'Pedido', grupo: 'Pedido', tipo: 'pedido', padrao: true, dado: 'orcamento', ordem: 'orcamento' },
		mensagem: { rotulo: 'Mensagem', grupo: 'Ocorrência', tipo: 'texto', padrao: true, dado: 'mensagem', ordem: 'mensagem' },

		codigo_lido: { rotulo: 'Código lido', grupo: 'Ocorrência', tipo: 'texto', dado: 'codigo_lido', ordem: 'codigo_lido' },
		produto_codigo: { rotulo: 'Cód. produto', grupo: 'Produto', tipo: 'numero', dado: 'produto', ordem: 'produto' },
		produto_referencia: { rotulo: 'Referência', grupo: 'Produto', tipo: 'texto', dado: 'produto_referencia', ordem: 'produto_referencia' },
		sequencia: { rotulo: 'Item do pedido', grupo: 'Ocorrência', tipo: 'numero', dado: 'sequencia', ordem: 'sequencia' },
		qtde_pedido: { rotulo: 'Qtde. do pedido', grupo: 'Ocorrência', tipo: 'quantidade', dado: 'qtde_pedido', ordem: 'qtde_pedido' },
		qtde_separada: { rotulo: 'Qtde. já separada', grupo: 'Ocorrência', tipo: 'quantidade', dado: 'qtde_separada', ordem: 'qtde_separada' },
		fator_qtde: { rotulo: 'Fator da embalagem', grupo: 'Ocorrência', tipo: 'quantidade', dado: 'fator_qtde', ordem: 'fator_qtde' },
		tipo_pedido: { rotulo: 'Tipo de pedido', grupo: 'Pedido', tipo: 'texto', dado: 'tipo_pedido_rotulo', ordem: 'tipo_pedido' },
		cliente: { rotulo: 'Cliente / fornecedor', grupo: 'Pedido', tipo: 'texto', dado: 'cliente_nome', ordem: 'cliente_nome' },
		empresa: { rotulo: 'Empresa', grupo: 'Pedido', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa_id' },
		estacao: { rotulo: 'Computador', grupo: 'Ocorrência', tipo: 'texto', dado: 'estacao', ordem: 'estacao' },
		resultado: { rotulo: 'Resultado da separação', grupo: 'Sessão de separação', tipo: 'texto', dado: 'resultado_rotulo', ordem: 'resultado' },
		sessao_id: { rotulo: 'Nº da separação', grupo: 'Sessão de separação', tipo: 'numero', dado: 'sessao_id', ordem: 'sessao_id' },
		versao_app: { rotulo: 'Versão do MaestriaTech Separação', grupo: 'Sessão de separação', tipo: 'texto', dado: 'versao_app', ordem: false },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Itens fora do pedido', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['FORA_DO_PEDIDO'] }] } },
	{ nome: 'Quantidade acima do vendido', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['ACIMA_DO_VENDIDO'] }] } },
	{ nome: 'Embalagem com fator maior que 1', definicao: { op: 'E', itens: [{ campo: 'fator_qtde', operador: 'maior', valor: 1 }] } },
	{ nome: 'Separações com 3 ou mais ocorrências', definicao: { op: 'E', itens: [{ campo: 'sessao_ocorrencias', operador: 'maior_igual', valor: 3 }] } },
	{ nome: 'Conferência do recebimento (compras)', definicao: { op: 'E', itens: [{ campo: 'tipo_pedido', operador: 'em', valor: ['C'] }] } },
	{ nome: 'Avarias no recebimento', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['AVARIA'] }] } },
	{ nome: 'Separações canceladas', definicao: { op: 'E', itens: [{ campo: 'resultado', operador: 'em', valor: ['C'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** Opções das listas: tipos, colaboradores com ocorrência e empresas liberadas para o usuário. */
async function opcoes(req) {
	const filial = await filiais.condicao(req, 'e.FILIAL');
	const [colaboradores, empresas] = await Promise.all([
		consultar(`
			SELECT v.CODIGO valor, v.NOME nome, v.APELIDO apelido
			  FROM ${P()}_publico.cad_vend v
			 WHERE v.CODIGO IN (SELECT DISTINCT USUARIO_ID FROM ${P()}_xlog.separacao_ocorrencia)
			    OR v.CODIGO IN (SELECT DISTINCT USUARIO_ID FROM ${P()}_xlog.separacao_sessao)
			 ORDER BY v.NOME`).catch(() => []),
		consultar(`SELECT e.FILIAL valor, e.NOME_REDUZ nome FROM ${P()}_principal.empresas e WHERE 1 = 1${filial} ORDER BY e.FILIAL`).catch(() => []),
	]);
	return {
		tipo: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		usuario: colaboradores.map((c) => ({ valor: c.valor, texto: `${c.valor} - ${String(c.nome || c.apelido || '').trim()}` })),
		empresa: empresas.map((e) => ({ valor: e.valor, texto: `${e.valor} - ${String(e.nome || '').trim()}` })),
		resultado: Object.entries(RESULTADOS).map(([valor, texto]) => ({ valor, texto })),
		tipo_pedido: Object.entries(TIPOS_PEDIDO).map(([valor, texto]) => ({ valor, texto })),
	};
}

/** GET /separacao_ocorrencia/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const listas = await opcoes(req);
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (listas[c.campo] ? { ...c, opcoes: listas[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS, opcoes: listas });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ocorrências da separação:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, opcoes };
