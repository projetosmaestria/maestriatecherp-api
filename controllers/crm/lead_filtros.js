const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const regras = require('./lead_regras');

/*
 * Filtro avançado e colunas da grid de CRM e BI > Leads (191 - CRM Lista de Leads; untLeads.pas do SAX desktop).
 * Apelidos da listagem (controllers/crm/lead.js): l = lead (crm_lead), est = estratégia, fa = fase e si = situação
 * (cad_status), ev = evento (crm_eventos), md = mídia do evento, ven = vendedor, ope = operador, cap = captador e
 * cad = quem cadastrou (cad_vend), ind = lead que indicou. Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no
 * cadastro (nenhum campo é restrito por permissão: a visibilidade do lead já vale para a linha inteira).
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

const nomeVend = (a) => `TRIM(COALESCE(NULLIF(TRIM(${a}.APELIDO), ''), ${a}.NOME))`;
const TELEFONE = () => `(SELECT TRIM(c.NUM_TELEFONE) FROM ${PRI()}.crm_lead_contato c WHERE c.LIG_ID_LEAD = l.ID_LEAD ORDER BY c.ID_CONTATO LIMIT 1)`;
const TELEFONES = () => `(SELECT GROUP_CONCAT(TRIM(c.NUM_TELEFONE) SEPARATOR ' / ') FROM ${PRI()}.crm_lead_contato c WHERE c.LIG_ID_LEAD = l.ID_LEAD)`;
const QTD_CONTATOS = () => `(SELECT COUNT(*) FROM ${PRI()}.crm_lead_contato c WHERE c.LIG_ID_LEAD = l.ID_LEAD)`;
const QTD_NOTAS = () => `(SELECT COUNT(*) FROM ${PRI()}.crm_lead_auditoria n WHERE n.LIG_ID_LEAD = l.ID_LEAD AND COALESCE(n.STATUS, '') <> 'HISTORICO' AND COALESCE(n.REGISTRO, 'False') <> 'True')`;
const ULTIMA_NOTA = () => `(SELECT MAX(n.DATA_REGISTRO) FROM ${PRI()}.crm_lead_auditoria n WHERE n.LIG_ID_LEAD = l.ID_LEAD AND COALESCE(n.STATUS, '') <> 'HISTORICO' AND COALESCE(n.REGISTRO, 'False') <> 'True')`;
const QTD_EVENTOS = () => `(SELECT COUNT(*) FROM ${PRI()}.crm_lead_eventos e WHERE e.LIG_ID_LEAD = l.ID_LEAD)`;
const QTD_INDICADOS = () => `(SELECT COUNT(*) FROM ${PRI()}.crm_lead x WHERE x.lig_id_lead = l.ID_LEAD)`;
const CLIENTE = () => `(SELECT MIN(cv.CODIGO) FROM ${PUB()}.cad_clie cv WHERE cv.LIG_ID_LEAD = l.ID_LEAD)`;
const OPORTUNIDADES = () => `(SELECT COUNT(*) FROM ${PRI()}.crm_oportunidade o WHERE o.LEAD_ORIGEM_ID = l.ID_LEAD)`;
const RETORNO_DIA = `DATE(${regras.RETORNO('l')})`;
const PROXIMO_RETORNO_ABERTO = `IF(COALESCE(l.RETORNO_CONCLUIDO, 'N') = 'S', NULL, ${RETORNO_DIA})`;

const TIPOS_PESSOA = [{ valor: 'FISICA', texto: 'Física' }, { valor: 'JURIDICA', texto: 'Jurídica' }];

const CAMPOS = () => ({
	nome: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 'l.DESCRICAO' },
	codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'l.ID_LEAD' },
	tipo_pessoa: { rotulo: 'Tipo de pessoa', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'UPPER(TRIM(l.TIPO_PESSOA))' },
	cpf_cnpj: { rotulo: 'CPF/CNPJ', grupo: 'Identificação', tipo: 'texto', sql: 'l.CPF_CNPJ' },
	email: { rotulo: 'E-mail', grupo: 'Contato', tipo: 'texto', sql: 'l.EMAIL' },
	telefone: { rotulo: 'Telefone (qualquer contato)', grupo: 'Contato', tipo: 'texto', sql: TELEFONES() },
	qtd_contatos: { rotulo: 'Quantidade de telefones', grupo: 'Contato', tipo: 'numero', sql: QTD_CONTATOS() },
	nascimento: { rotulo: 'Nascimento', grupo: 'Identificação', tipo: 'data', sql: regras.data('l.DATA_NASCIMENTO') },
	observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: 'l.OBSERVACAO' },
	cidade: { rotulo: 'Cidade', grupo: 'Endereço', tipo: 'texto', sql: 'l.LOCALIDADE' },
	uf: { rotulo: 'UF', grupo: 'Endereço', tipo: 'texto', sql: 'l.UF' },
	bairro: { rotulo: 'Bairro', grupo: 'Endereço', tipo: 'texto', sql: 'l.BAIRRO' },
	cep: { rotulo: 'CEP', grupo: 'Endereço', tipo: 'texto', sql: 'l.CEP' },
	estrategia: { rotulo: 'Estratégia', grupo: 'Estratégia', tipo: 'lista', sql: 'l.LIG_ID_ESTRATEGIA' },
	fase: { rotulo: 'Fase', grupo: 'Estratégia', tipo: 'lista', sql: 'l.LIG_ID_FASE' },
	empresa: { rotulo: 'Empresa (da estratégia)', grupo: 'Estratégia', tipo: 'lista', sql: 'est.LIG_ID_EMPRESA' },
	situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'lista', sql: 'l.status_lead' },
	probabilidade: { rotulo: 'Probabilidade', grupo: 'Situação', tipo: 'lista', valorTexto: true, sql: 'UPPER(TRIM(l.PROBABILIDADE))' },
	convertido: { rotulo: 'Convertido em cliente', grupo: 'Situação', tipo: 'sn', sql: `IF(${regras.CONVERTIDO('l')} = 1, 'S', 'N')` },
	vencido: { rotulo: 'Vencido', grupo: 'Situação', tipo: 'sn', sql: `IF(${regras.VENCIDO('l')} = 1, 'S', 'N')` },
	duplicado: { rotulo: 'Possível duplicado', grupo: 'Situação', tipo: 'sn', sql: `IF(${regras.DUPLICADO('l')} = 1, 'S', 'N')` },
	encerrado: { rotulo: 'Numa fase que encerra a estratégia', grupo: 'Situação', tipo: 'sn', sql: `IF(UPPER(COALESCE(fa.ENCERRA_ESTRATEGIA, 'False')) = 'TRUE', 'S', 'N')` },
	evento: { rotulo: 'Evento', grupo: 'Origem', tipo: 'lista', sql: 'l.LIG_ID_EVENTO' },
	midia: { rotulo: 'Mídia (do evento)', grupo: 'Origem', tipo: 'lista', sql: 'ev.id_midia' },
	campanha: { rotulo: 'Campanha (do evento)', grupo: 'Origem', tipo: 'lista', sql: 'ev.id_campanha' },
	evento_adicional: {
		rotulo: 'Tem o evento adicional', grupo: 'Origem', tipo: 'lista',
		sql: `(SELECT e.LIG_ID_EVENTO FROM ${PRI()}.crm_lead_eventos e WHERE e.LIG_ID_LEAD = l.ID_LEAD ORDER BY e.DATACADASTRO DESC LIMIT 1)`,
	},
	qtd_eventos: { rotulo: 'Quantidade de eventos adicionais', grupo: 'Origem', tipo: 'numero', sql: QTD_EVENTOS() },
	indicado_por: { rotulo: 'Indicado pelo lead (código)', grupo: 'Origem', tipo: 'numero', sql: 'NULLIF(l.lig_id_lead, 0)' },
	qtd_indicados: { rotulo: 'Quantidade de leads indicados', grupo: 'Origem', tipo: 'numero', sql: QTD_INDICADOS() },
	vendedor: { rotulo: 'Vendedor', grupo: 'Pessoas', tipo: 'lista', sql: 'l.lig_id_responsavel' },
	operador: { rotulo: 'Operador', grupo: 'Pessoas', tipo: 'lista', sql: 'l.lig_id_operador' },
	captador: { rotulo: 'Captador', grupo: 'Pessoas', tipo: 'lista', sql: 'l.LIG_ID_CAPTADOR' },
	cadastrado_por: { rotulo: 'Cadastrado por', grupo: 'Pessoas', tipo: 'lista', sql: 'l.LIG_ID_COLABORADOR' },
	responsavel_retorno: { rotulo: 'Responsável pelo retorno', grupo: 'Retorno', tipo: 'lista', sql: 'l.USUARIO_RETORNO_ID' },
	data_retorno: { rotulo: 'Data do retorno', grupo: 'Retorno', tipo: 'data', sql: RETORNO_DIA },
	retorno_concluido: { rotulo: 'Retorno concluído', grupo: 'Retorno', tipo: 'sn', sql: "IF(l.RETORNO_CONCLUIDO = 'S', 'S', 'N')" },
	data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: regras.data('l.DATA_CADASTRO') },
	data_vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'data', sql: regras.data('l.data_vencimento') },
	data_atribuicao: { rotulo: 'Data da atribuição', grupo: 'Datas', tipo: 'data', sql: regras.data('l.data_atribuicao') },
	data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: regras.data('l.DATA_ALTERACAO') },
	data_conversao: { rotulo: 'Data da conversão', grupo: 'Datas', tipo: 'data', sql: regras.data('l.DATA_CONVERSAO') },
	data_termino: { rotulo: 'Data de encerramento da estratégia', grupo: 'Datas', tipo: 'data', sql: regras.data('l.DATA_TERMINO_EFETIVO') },
	cliente: { rotulo: 'Cliente convertido (código)', grupo: 'Conversão', tipo: 'numero', sql: CLIENTE() },
	oportunidades: { rotulo: 'Oportunidades originadas', grupo: 'Conversão', tipo: 'numero', sql: OPORTUNIDADES() },
	notas: { rotulo: 'Quantidade de notas', grupo: 'Notas', tipo: 'numero', sql: QTD_NOTAS() },
	ultima_nota: { rotulo: 'Data da última nota', grupo: 'Notas', tipo: 'data', sql: ULTIMA_NOTA() },
});

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): codigo, lead (nome em destaque com o e-mail e o
 * telefone), fase (com a cor do Status), situacao (selo com a cor), probabilidade (selo), vencimento (data com o
 * aviso de vencido), retorno (data e hora com hoje/atrasado) e convertido (selo).
 */
const COLUNAS = () => ({
	codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
	lead: { rotulo: 'Lead', grupo: 'Identificação', tipo: 'lead', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
	email: { rotulo: 'E-mail', grupo: 'Contato', tipo: 'texto', dado: 'email', ordem: 'email' },
	telefone: { rotulo: 'Telefone', grupo: 'Contato', tipo: 'texto', dado: 'telefone' },
	telefones: { rotulo: 'Todos os telefones', grupo: 'Contato', tipo: 'texto', sql: TELEFONES() },
	cpf_cnpj: { rotulo: 'CPF/CNPJ', grupo: 'Identificação', tipo: 'texto', sql: 'TRIM(l.CPF_CNPJ)' },
	cidade: { rotulo: 'Cidade / UF', grupo: 'Endereço', tipo: 'texto', sql: `CONCAT_WS(' / ', NULLIF(TRIM(l.LOCALIDADE), ''), NULLIF(TRIM(l.UF), ''))` },
	evento: { rotulo: 'Evento', grupo: 'Origem', tipo: 'texto', padrao: true, dado: 'evento', ordem: 'evento' },
	midia: { rotulo: 'Mídia', grupo: 'Origem', tipo: 'texto', dado: 'midia', ordem: 'midia' },
	estrategia: { rotulo: 'Estratégia', grupo: 'Estratégia', tipo: 'texto', dado: 'estrategia', ordem: 'estrategia' },
	fase: { rotulo: 'Fase', grupo: 'Estratégia', tipo: 'fase', padrao: true, dado: 'fase', ordem: 'fase' },
	situacao: { rotulo: 'Situação', grupo: 'Situação', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
	probabilidade: { rotulo: 'Probabilidade', grupo: 'Situação', tipo: 'probabilidade', padrao: true, dado: 'probabilidade', ordem: 'probabilidade' },
	vendedor: { rotulo: 'Vendedor', grupo: 'Pessoas', tipo: 'texto', padrao: true, dado: 'vendedor', ordem: 'vendedor' },
	operador: { rotulo: 'Operador', grupo: 'Pessoas', tipo: 'texto', dado: 'operador', ordem: 'operador' },
	captador: { rotulo: 'Captador', grupo: 'Pessoas', tipo: 'texto', dado: 'captador', ordem: 'captador' },
	cadastrado_por: { rotulo: 'Cadastrado por', grupo: 'Pessoas', tipo: 'texto', sql: nomeVend('cad') },
	vencimento: { rotulo: 'Vencimento', grupo: 'Datas', tipo: 'vencimento', padrao: true, dado: 'vencimento', ordem: 'vencimento' },
	proximo_retorno: { rotulo: 'Próximo retorno', grupo: 'Retorno', tipo: 'retorno', padrao: true, dado: 'proximo_retorno', ordem: 'proximo_retorno' },
	data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	data_atribuicao: { rotulo: 'Atribuição', grupo: 'Datas', tipo: 'data', sql: regras.data('l.data_atribuicao') },
	data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: regras.data('l.DATA_ALTERACAO') },
	data_conversao: { rotulo: 'Conversão', grupo: 'Datas', tipo: 'data', sql: regras.data('l.DATA_CONVERSAO') },
	convertido: { rotulo: 'Convertido', grupo: 'Situação', tipo: 'convertido', dado: 'convertido', ordem: 'convertido' },
	ultima_nota: { rotulo: 'Última nota', grupo: 'Notas', tipo: 'data', sql: ULTIMA_NOTA() },
	notas: { rotulo: 'Notas', grupo: 'Notas', tipo: 'numero', sql: QTD_NOTAS() },
	indicado_por: { rotulo: 'Indicado por', grupo: 'Origem', tipo: 'texto', sql: `TRIM(ind.DESCRICAO)` },
});

const ATALHOS = [
	{ nome: 'Vencidos não convertidos', definicao: { op: 'E', itens: [{ campo: 'vencido', operador: 'sim' }, { campo: 'convertido', operador: 'nao' }] } },
	{ nome: 'Quentes sem vendedor', definicao: { op: 'E', itens: [{ campo: 'probabilidade', operador: 'em', valor: ['QUENTE'] }, { campo: 'vendedor', operador: 'vazio' }] } },
	{ nome: 'Retorno atrasado', definicao: { op: 'E', itens: [{ campo: 'data_retorno', operador: 'mais_de_dias', valor: 0 }, { campo: 'retorno_concluido', operador: 'nao' }] } },
	{ nome: 'Possíveis duplicados', definicao: { op: 'E', itens: [{ campo: 'duplicado', operador: 'sim' }] } },
	{ nome: 'Sem telefone', definicao: { op: 'E', itens: [{ campo: 'qtd_contatos', operador: 'igual', valor: 0 }] } },
];

/** Quem consulta a tela vê todos os campos (nenhum é restrito por permissão ou integração). */
async function permitido() {
	return () => true;
}

/** Listas das opções (filtros da tela, filtro avançado e cadastro). */
async function listas(req) {
	const condicaoEmpresa = await filiais.condicao(req, 'e.LIG_ID_EMPRESA');
	const verdadeiro = (c) => `UPPER(COALESCE(${c}, 'False')) = 'TRUE'`;
	const [estrategias, fases, situacoes, colaboradores, eventos, midias, campanhas, empresas] = await Promise.all([
		consultar(`SELECT e.ID_ESTRATEGIA valor, IF(UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', CONCAT(TRIM(e.DESCRICAO), ' (inativa)'), TRIM(e.DESCRICAO)) texto,
			IF(UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo, e.LIG_ID_EMPRESA empresa
			FROM ${PRI()}.crm_estrategia e WHERE 1 = 1${condicaoEmpresa} ORDER BY UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', e.DESCRICAO`).catch(() => []),
		consultar(`SELECT DISTINCT st.CODIGO valor, TRIM(st.DESCRICAO) texto FROM ${PRI()}.crm_estrategia_fase f JOIN ${PUB()}.cad_status st ON st.CODIGO = f.LIG_ID_FASE ORDER BY st.DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto, COALESCE(COR, 0) cor,
			IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', 'N', 'S') ativo
			FROM ${PUB()}.cad_status WHERE ${verdadeiro('mostrar_lead')} ORDER BY UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', DESCRICAO`).catch(() => []),
		consultar(`SELECT CODIGO valor, IF(COALESCE(ATIVO, 'S') = 'N', CONCAT(${nomeVend('v')}, ' (inativo)'), ${nomeVend('v')}) texto, IF(COALESCE(ATIVO, 'S') = 'N', 'N', 'S') ativo
			FROM ${PUB()}.cad_vend v ORDER BY COALESCE(ATIVO, 'S') = 'N', ${nomeVend('v')}`).catch(() => []),
		consultar(`SELECT e.id valor, IF(COALESCE(e.ativo, 1) = 0, CONCAT(TRIM(e.descricao), ' (inativo)'), TRIM(e.descricao)) texto, IF(COALESCE(e.ativo, 1) = 0, 'N', 'S') ativo,
			e.id_midia midia, TRIM(m.descricao) midia_nome
			FROM ${PRI()}.crm_eventos e LEFT JOIN ${PRI()}.crm_midias m ON m.id = e.id_midia ORDER BY COALESCE(e.ativo, 1) = 0, e.descricao`).catch(() => []),
		consultar(`SELECT id valor, TRIM(descricao) texto FROM ${PRI()}.crm_midias ORDER BY descricao`).catch(() => []),
		consultar(`SELECT id valor, TRIM(descricao) texto FROM ${PRI()}.crm_campanhas ORDER BY descricao`).catch(() => []),
		consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL))) texto
			FROM ${PRI()}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`).catch(() => []),
	]);
	return { estrategias, fases, situacoes, colaboradores, eventos, midias, campanhas, empresas };
}

/** GET /crm_lead/filtros — campos, operadores e filtros prontos do filtro avançado, e as colunas da grid. */
async function catalogo(req, res) {
	if (await regras.semPermissao(req, res, '01')) return;
	try {
		const l = await listas(req);
		const so = (lista) => lista.map(({ valor, texto }) => ({ valor, texto }));
		const opcoes = {
			tipo_pessoa: TIPOS_PESSOA, probabilidade: regras.PROBABILIDADES, situacao: so(l.situacoes), estrategia: so(l.estrategias), fase: l.fases,
			empresa: l.empresas, evento: so(l.eventos), evento_adicional: so(l.eventos), midia: l.midias, campanha: l.campanhas,
			vendedor: so(l.colaboradores), operador: so(l.colaboradores), captador: so(l.colaboradores), cadastrado_por: so(l.colaboradores),
			responsavel_retorno: so(l.colaboradores),
		};
		const campos = catalogoPublico(CAMPOS(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos, atalhos: ATALHOS, colunas: colunasGrid.catalogoPublico(COLUNAS()) });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros dos leads:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = {
	campos: CAMPOS, colunas: COLUNAS, permitido, catalogo, listas, ATALHOS, TIPOS_PESSOA,
	nomeVend, TELEFONE, PROXIMO_RETORNO_ABERTO,
};
