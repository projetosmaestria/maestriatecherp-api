const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Financeiro > Modelos de carta de cobrança (services/financeiro/cobranca/modelo_carta.js,
 * SQL sobre ${DB_PREFIX}_principal.configuracao_carta_cobranca "m" com a empresa em "e"). Mantenha CAMPOS e COLUNAS
 * alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.prefixo();
const FORMATOS = {
	EMAIL_HTML: 'E-mail (HTML)', WHATSAPP_TEXT: 'WhatsApp (texto)', WHATSAPP_OFICIAL: 'WhatsApp oficial (modelo aprovado)', WHATSAPP_MODELO_MENSAGEM: 'WhatsApp - modelo de mensagem',
};
const ANEXOS = { SEM_ANEXO: 'Sem anexo', DOCUMENTO_BOLETO: 'Boleto bancário (PDF)' };

const SQL = {
	// Regras de cobrança automática que usam o modelo (tabela pequena, com índice na coluna)
	REGRAS: () => `(SELECT COUNT(*) FROM ${P()}_principal.parametros_cobranca_automatica pca WHERE pca.CARTA_COBRANCA_ID = m.ID)`,
	TEXTO: 'CONVERT(m.CONFIGURACAO USING latin1)',
	MODELO: "IF(m.FORMATO IN ('WHATSAPP_OFICIAL', 'WHATSAPP_MODELO_MENSAGEM'), TRIM(CONVERT(m.WHATSAPP_OFICIAL_NOME USING utf8)), '')",
	PREENCHIDO: "IF(IF(m.FORMATO IN ('WHATSAPP_OFICIAL', 'WHATSAPP_MODELO_MENSAGEM'), IFNULL(TRIM(m.WHATSAPP_OFICIAL_TEMPLATE_ID), ''), IFNULL(m.CONFIGURACAO, '')) <> '', 'S', 'N')",
	LACOS: "IF(CONVERT(m.CONFIGURACAO USING latin1) LIKE '%»»[LOOP%', 'S', 'N')",
	// Situação do modelo (coluna do SAX Web, script_carta_cobranca_ajustes.sql)
	ATIVO: "IFNULL(m.ATIVO, 'S')",
	// Envios com o modelo: cartas enviadas, envios de boleto e fila do XKEYchat (índices em CARTA_COBRANCA_ID, mesmo script)
	ENVIOS: () => `((SELECT COUNT(*) FROM ${bancoEmpresa.banco('financeiro')}.cobranca_conta_receber ccr WHERE ccr.CARTA_COBRANCA_ID = m.ID)
		+ (SELECT COUNT(*) FROM ${bancoEmpresa.banco('financeiro')}.ct_receb_envios cre WHERE cre.CARTA_COBRANCA_ID = m.ID)
		+ (SELECT COUNT(*) FROM ${P()}_principal.xkeychat_envio xe WHERE xe.CARTA_COBRANCA_ID = m.ID))`,
};

function campos() {
	return {
		descricao: { rotulo: 'Descrição', grupo: 'Modelo', tipo: 'texto', sql: 'm.DESCRICAO' },
		formato: { rotulo: 'Formato', grupo: 'Modelo', tipo: 'lista', valorTexto: true, sql: 'm.FORMATO' },
		empresa: { rotulo: 'Empresa', grupo: 'Modelo', tipo: 'lista', sql: 'm.FILIAL' },
		ativo: { rotulo: 'Ativo', grupo: 'Modelo', tipo: 'sn', sql: SQL.ATIVO },
		preenchido: { rotulo: 'Preenchido (texto ou modelo escolhido)', grupo: 'Modelo', tipo: 'sn', sql: SQL.PREENCHIDO },
		texto: { rotulo: 'Texto da carta', grupo: 'Texto', tipo: 'texto', sql: SQL.TEXTO },
		lacos: { rotulo: 'Repete os títulos vencidos/a vencer', grupo: 'Texto', tipo: 'sn', sql: SQL.LACOS },
		modelo: { rotulo: 'Modelo aprovado do MaestriaTech Chat', grupo: 'XKEYchat', tipo: 'texto', sql: SQL.MODELO },
		anexo: { rotulo: 'Anexo do modelo aprovado', grupo: 'XKEYchat', tipo: 'lista', valorTexto: true, sql: "IFNULL(m.WHATSAPP_OFICIAL_ANEXO, 'SEM_ANEXO')" },
		regras: { rotulo: 'Regras de cobrança automática', grupo: 'Uso', tipo: 'numero', sql: SQL.REGRAS() },
		envios: { rotulo: 'Envios (cartas, boletos e MaestriaTech Chat)', grupo: 'Uso', tipo: 'numero', sql: SQL.ENVIOS() },
		codigo: { rotulo: 'Código', grupo: 'Modelo', tipo: 'numero', sql: 'm.ID' },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, modelo_carta, formato_carta, empresa, situacao_modelo e contagem. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Modelo', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Modelo', grupo: 'Modelo', tipo: 'modelo_carta', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		formato: { rotulo: 'Formato', grupo: 'Modelo', tipo: 'formato_carta', padrao: true, dado: 'formato_nome', ordem: 'formato' },
		empresa: { rotulo: 'Empresa', grupo: 'Modelo', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'empresa' },
		modelo: { rotulo: 'Modelo do MaestriaTech Chat', grupo: 'XKEYchat', tipo: 'texto', padrao: true, dado: 'template_nome', ordem: 'modelo' },
		anexo: { rotulo: 'Anexo', grupo: 'XKEYchat', tipo: 'texto', dado: 'anexo_nome' },
		regras: { rotulo: 'Regras automáticas', grupo: 'Uso', tipo: 'contagem', padrao: true, dado: 'regras', ordem: 'regras' },
		envios: { rotulo: 'Envios', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: SQL.ENVIOS() },
		situacao: { rotulo: 'Situação', grupo: 'Modelo', tipo: 'situacao_modelo', dado: 'ativo', ordem: 'situacao' },
		preenchido: { rotulo: 'Preenchido', grupo: 'Modelo', tipo: 'sn', sql: SQL.PREENCHIDO },
		lacos: { rotulo: 'Repete títulos', grupo: 'Texto', tipo: 'sn', sql: SQL.LACOS },
		resumo: { rotulo: 'Início do texto', grupo: 'Texto', tipo: 'texto', dado: 'resumo' },
	};
}

const ATALHOS = [
	{ nome: 'Modelos de WhatsApp', definicao: { op: 'E', itens: [{ campo: 'formato', operador: 'em', valor: ['WHATSAPP_TEXT', 'WHATSAPP_OFICIAL', 'WHATSAPP_MODELO_MENSAGEM'] }] } },
	{ nome: 'Usados na cobrança automática', definicao: { op: 'E', itens: [{ campo: 'regras', operador: 'maior', valor: 0 }] } },
	{ nome: 'Inativos', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'nao' }] } },
	{ nome: 'Ativos sem uso (sem regra e sem envio)', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'regras', operador: 'igual', valor: 0 }, { campo: 'envios', operador: 'igual', valor: 0 }] } },
	{ nome: 'Vazios (sem texto ou sem modelo escolhido)', definicao: { op: 'E', itens: [{ campo: 'preenchido', operador: 'nao' }] } },
	{ nome: 'Com o boleto anexo', definicao: { op: 'E', itens: [{ campo: 'anexo', operador: 'em', valor: ['DOCUMENTO_BOLETO'] }] } },
];

/** Todos os campos valem para quem consulta a tela. */
async function permitido() {
	return () => true;
}

/** GET /modelo_carta/filtros — campos, operadores, opções das listas (empresas liberadas) e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await db_principal.query(`SELECT FILIAL valor, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) texto
			FROM ${P()}_principal.empresas WHERE 1 = 1 ${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`, { type: QueryTypes.SELECT }).catch(() => []);
		const opcoes = {
			formato: Object.entries(FORMATOS).map(([valor, texto]) => ({ valor, texto })),
			anexo: Object.entries(ANEXOS).map(([valor, texto]) => ({ valor, texto })),
			empresa: empresas.map((e) => ({ valor: String(e.valor), texto: `${e.valor} - ${e.texto}` })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos modelos de carta de cobrança:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { FORMATOS, ANEXOS, SQL, campos, colunas, permitido, catalogo, ATALHOS };
