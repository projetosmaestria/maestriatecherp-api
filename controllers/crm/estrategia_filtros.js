const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de CRM e BI > Cadastros > Estratégias (194, crm_estrategia + crm_estrategia_fase)
 * e CRM e BI > Configurações > Status de oportunidades (1049, status_oportunidade_crm), cadastros do CRM do SAX
 * desktop (TFRM_ConsultaEstrategia e TFRM_ConsultaStatusOportunidadeCRM). Apelidos das listagens
 * (controllers/crm/estrategia.js e status_oportunidade.js): e = estratégia (emp = empresa), s = status de oportunidade.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements = {}) => principal.query(sql, { replacements, type: QueryTypes.SELECT });

// Datas do desktop (date; "0000-00-00" vale como vazia)
const data = (coluna) => `NULLIF(${coluna}, '0000-00-00')`;
// SITUACAO do desktop: 'True' ativa, 'False' inativa (vazio vale como ativa)
const ATIVA = `IF(UPPER(COALESCE(e.SITUACAO, 'True')) = 'FALSE', 'N', 'S')`;
const FASES = () => `(SELECT COUNT(*) FROM ${PRI}.crm_estrategia_fase f WHERE f.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA)`;
const FASES_TEXTO = () => `(SELECT GROUP_CONCAT(TRIM(st.DESCRICAO) ORDER BY f.PRIORIDADE, f.ID_REGISTRO SEPARATOR ' › ')
	FROM ${PRI}.crm_estrategia_fase f LEFT JOIN ${PUB}.cad_status st ON st.CODIGO = f.LIG_ID_FASE WHERE f.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA)`;
const ENCERRA = () => `(SELECT COUNT(*) FROM ${PRI}.crm_estrategia_fase f JOIN ${PUB}.cad_status st ON st.CODIGO = f.LIG_ID_FASE
	WHERE f.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA AND UPPER(COALESCE(st.ENCERRA_ESTRATEGIA, 'False')) = 'TRUE')`;
const LEADS = () => `(SELECT COUNT(*) FROM ${PRI}.crm_lead l WHERE l.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA)`;
const OPORTUNIDADES = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade o WHERE o.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA)`;
const OPORTUNIDADES_STATUS = () => `(SELECT COUNT(*) FROM ${PRI}.crm_oportunidade o WHERE o.STATUS_OPORTUNIDADE_ID = s.ID)`;
const ENCERRADO = `IF(s.SITUACAO_INTERNA = 1, 'S', 'N')`;
const PADRAO_ENCERRAMENTO = () => `IF(EXISTS(SELECT 1 FROM ${PRI}.crm_parametros p WHERE p.STATUS_ENCERRA_TAREFA = s.ID), 'S', 'N')`;

const CAMPOS = {
	estrategia: () => ({
		descricao: { rotulo: 'Descrição', grupo: 'Identificação', tipo: 'texto', sql: 'e.DESCRICAO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'e.ID_ESTRATEGIA' },
		ativo: { rotulo: 'Ativa', grupo: 'Identificação', tipo: 'sn', sql: ATIVA },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'e.LIG_ID_EMPRESA' },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Identificação', tipo: 'data', sql: data('e.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Identificação', tipo: 'data', sql: data('e.DATA_ALTERACAO') },
		fases: { rotulo: 'Quantidade de fases', grupo: 'Fases', tipo: 'numero', sql: FASES() },
		fase: {
			rotulo: 'Tem a fase', grupo: 'Fases', tipo: 'lista',
			sql: `(SELECT f.LIG_ID_FASE FROM ${PRI}.crm_estrategia_fase f WHERE f.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA LIMIT 1)`,
			// "é um destes" / "não é nenhum destes" comparam com qualquer fase da estratégia
			emLista: (valores) => `EXISTS(SELECT 1 FROM ${PRI}.crm_estrategia_fase f WHERE f.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA AND f.LIG_ID_FASE IN (${valores}))`,
			semValor: `NOT EXISTS(SELECT 1 FROM ${PRI}.crm_estrategia_fase f WHERE f.LIG_ID_ESTRATEGIA = e.ID_ESTRATEGIA)`,
		},
		encerra: { rotulo: 'Fases que encerram a estratégia', grupo: 'Fases', tipo: 'numero', sql: ENCERRA() },
		leads: { rotulo: 'Leads com a estratégia', grupo: 'Uso', tipo: 'numero', sql: LEADS() },
		oportunidades: { rotulo: 'Oportunidades com a estratégia', grupo: 'Uso', tipo: 'numero', sql: OPORTUNIDADES() },
	}),
	status_oportunidade: () => ({
		descricao: { rotulo: 'Nome', grupo: 'Identificação', tipo: 'texto', sql: 's.NOME_EXTERNO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 's.ID' },
		encerrado: { rotulo: 'Encerra a oportunidade', grupo: 'Identificação', tipo: 'sn', sql: ENCERRADO },
		padrao_encerramento: {
			rotulo: 'Usado ao encerrar a estratégia', grupo: 'Uso', tipo: 'sn', sql: PADRAO_ENCERRAMENTO(),
			ajuda: 'Status escolhido em Empresas > Parâmetros da empresa > CRM para as oportunidades que chegam à fase de encerramento.',
		},
		oportunidades: { rotulo: 'Oportunidades com o status', grupo: 'Uso', tipo: 'numero', sql: OPORTUNIDADES_STATUS() },
	}),
};

/*
 * Colunas da grid. Tipos próprios das telas (desenhados no front, crm/cadastros/utils/listagem.js): codigo, titulo,
 * ativo (selo), contagem, fases (sequência de fases), cor (amostra) e encerrado (selo Aberta/Encerrada).
 */
const COLUNAS = {
	estrategia: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Estratégia', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		fases: { rotulo: 'Fases', grupo: 'Fases', tipo: 'fases', padrao: true, dado: 'fases_texto', ordem: false },
		qtd_fases: { rotulo: 'Quantidade de fases', grupo: 'Fases', tipo: 'contagem', dado: 'qtd_fases', ordem: 'qtd_fases' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'texto', dado: 'empresa_nome', ordem: 'empresa' },
		leads: { rotulo: 'Leads', grupo: 'Uso', tipo: 'contagem', sql: LEADS() },
		oportunidades: { rotulo: 'Oportunidades', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: OPORTUNIDADES() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Identificação', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Identificação', tipo: 'data', dado: 'data_alteracao', ordem: 'data_alteracao' },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'ativo', padrao: true, dado: 'ativo', ordem: 'ativo' },
	}),
	status_oportunidade: () => ({
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', padrao: true, dado: 'codigo', ordem: 'codigo' },
		cor: { rotulo: 'Cor', grupo: 'Identificação', tipo: 'cor', padrao: true, dado: 'cor_hex', ordem: false },
		descricao: { rotulo: 'Status', grupo: 'Identificação', tipo: 'titulo', fixa: true, padrao: true, dado: 'descricao', ordem: 'descricao' },
		oportunidades: { rotulo: 'Oportunidades', grupo: 'Uso', tipo: 'contagem', padrao: true, sql: OPORTUNIDADES_STATUS() },
		padrao_encerramento: { rotulo: 'Usado ao encerrar a estratégia', grupo: 'Uso', tipo: 'sn', dado: 'padrao_encerramento', ordem: false },
		situacao: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'encerrado', padrao: true, dado: 'encerrado', ordem: 'encerrado' },
	}),
};

const ATALHOS = {
	estrategia: [
		{ nome: 'Sem fases', definicao: { op: 'E', itens: [{ campo: 'fases', operador: 'igual', valor: 0 }] } },
		{ nome: 'Sem fase de encerramento', definicao: { op: 'E', itens: [{ campo: 'encerra', operador: 'igual', valor: 0 }, { campo: 'fases', operador: 'maior', valor: 0 }] } },
		{ nome: 'Sem oportunidades', definicao: { op: 'E', itens: [{ campo: 'oportunidades', operador: 'igual', valor: 0 }] } },
	],
	status_oportunidade: [
		{ nome: 'Sem oportunidades', definicao: { op: 'E', itens: [{ campo: 'oportunidades', operador: 'igual', valor: 0 }] } },
	],
};

/** Quem consulta a tela vê todos os campos (nenhum é restrito por permissão ou integração). */
async function permitido() {
	return () => true;
}

/** Empresas que o usuário pode ver (Liberação de filial), para a lista de empresas do filtro e do cadastro. */
async function empresas(req) {
	const condicao = await filiais.condicao(req, 'FILIAL');
	return consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)),
		IF(COALESCE(ATIVO, 'S') = 'N', ' (inativa)', '')) texto FROM ${PRI}.empresas WHERE 1 = 1${condicao} ORDER BY COALESCE(ATIVO, 'S') = 'N', FILIAL`).catch(() => []);
}

/** Status marcados como fase do CRM (cad_status.MOSTRAR_FASE), ativos primeiro. */
function fasesDoCadastro() {
	return consultar(`SELECT CODIGO valor, IF(UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', CONCAT(TRIM(DESCRICAO), ' (inativo)'), TRIM(DESCRICAO)) texto
		FROM ${PUB}.cad_status WHERE UPPER(COALESCE(MOSTRAR_FASE, 'False')) = 'TRUE' ORDER BY UPPER(COALESCE(SITUACAO, 'True')) = 'FALSE', DESCRICAO`).catch(() => []);
}

/** GET /crm_<cadastro>/filtros — campos, operadores e filtros prontos. */
function catalogo(tipo) {
	return async (req, res) => {
		try {
			const opcoes = {};
			if (tipo === 'estrategia') [opcoes.empresa, opcoes.fase] = await Promise.all([empresas(req), fasesDoCadastro()]);
			const campos = catalogoPublico(CAMPOS[tipo](), await permitido(req))
				.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
				.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
			res.json({ campos, atalhos: ATALHOS[tipo] });
		} catch (erro) {
			console.error('Erro ao montar o catálogo de filtros do CRM:', erro);
			res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
		}
	};
}

const porTipo = (tipo) => ({ campos: CAMPOS[tipo], colunas: COLUNAS[tipo], permitido, catalogo: catalogo(tipo), ATALHOS: ATALHOS[tipo] });

module.exports = {
	estrategia: porTipo('estrategia'), status_oportunidade: porTipo('status_oportunidade'),
	empresas, fasesDoCadastro, ATIVA, FASES, FASES_TEXTO, ENCERRADO, PADRAO_ENCERRAMENTO, data,
};
