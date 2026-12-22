const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const filiais = require('../../utils/filiais_usuario');
const modulos = require('../../utils/modulos_cliente');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Cadastros > Imóveis (controllers/imobiliaria/imovel.js).
 * A listagem é SQL sobre principal.boxes com o apelido "b"; as expressões abaixo usam b.ID_BOX.
 * Campos marcados com `shopping` só valem para clientes com o módulo Shopping (como o desktop, que mostra os
 * coeficientes e o código externo só com ModuloBool('shopping')).
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = () => `${bancoEmpresa.prefixo()}_publico`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const TIPOS = { P: 'Própria', A: 'Administrada' };

// Clientes com Shopping registram a locação em shp_locacoes/shp_locacoes_box (ATIVO 'S'); os demais em locacoes/
// locacao_imoveis (ATIVO 'True'). preparar() lê o módulo uma vez por requisição e as expressões usam o valor guardado.
const shoppingDoBanco = new Map();
async function preparar() {
	const ativo = await modulos.ativo('shopping');
	shoppingDoBanco.set(bancoEmpresa.chave(), ativo);
	return ativo;
}
const comShopping = () => !!shoppingDoBanco.get(bancoEmpresa.chave());
const LOC_IMOB = "FROM locacao_imoveis li JOIN locacoes l ON l.ID_LOCACAO = li.LIG_ID_LOCACAO WHERE li.TIPO_IMOVEL = 'B' AND li.LIG_ID_IMOVEL = b.ID_BOX AND l.ATIVO = 'True'";
const LOC_SHP = "FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO WHERE sb.ID_BOX = b.ID_BOX AND sl.ATIVO = 'S'";
// Só as locações das empresas liberadas ao usuário (null = todas); no Shopping o box pode ter uma locação ativa em cada empresa
const daEmpresa = (liberadas) => (!liberadas ? '' : (liberadas.length ? ` AND sl.ID_FILIAL IN (${liberadas.map(Number).join(',')})` : ' AND 1 = 0'));
const ouShopping = (imob, shp) => (comShopping() ? `COALESCE(${imob}, ${shp})` : imob);

// Expressões (o apelido da tabela principal é "b")
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = b.LIG_ID_FILIAL)",
	tipo: () => "COALESCE((SELECT t.TIPOADM FROM box_tipoadmin t WHERE t.ID_TIPO = b.LIG_ID_TIPOADMIN), '')",
	// Proprietário principal (sem marcação, o de maior quota)
	proprietarioCodigo: () => "(SELECT s.LIG_CODIGO_SOCIO FROM box_socios s WHERE s.LIG_ID_BOX = b.ID_BOX ORDER BY s.PRINCIPAL = 'True' DESC, s.QUOTA_SOCIO DESC, s.ID_CONTROLE LIMIT 1)",
	proprietarioNome: () => `(SELECT TRIM(f.RAZAO_SOCIAL) FROM box_socios s JOIN ${publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO WHERE s.LIG_ID_BOX = b.ID_BOX ORDER BY s.PRINCIPAL = 'True' DESC, s.QUOTA_SOCIO DESC, s.ID_CONTROLE LIMIT 1)`,
	proprietarios: () => `(SELECT GROUP_CONCAT(TRIM(f.RAZAO_SOCIAL) SEPARATOR ', ') FROM box_socios s JOIN ${publico()}.cad_forn f ON f.CODIGO = s.LIG_CODIGO_SOCIO WHERE s.LIG_ID_BOX = b.ID_BOX)`,
	qtdProprietarios: () => '(SELECT COUNT(*) FROM box_socios s WHERE s.LIG_ID_BOX = b.ID_BOX)',
	// Locação ativa mais recente do imóvel (Imobiliária > Contratos de locação; Shopping > Locações)
	locacaoCodigo: (liberadas = null) => ouShopping(`(SELECT l.ID_LOCACAO ${LOC_IMOB} ORDER BY l.ID_LOCACAO DESC LIMIT 1)`, `(SELECT sl.ID_LOCACAO ${LOC_SHP}${daEmpresa(liberadas)} ORDER BY sl.ID_LOCACAO DESC LIMIT 1)`),
	// No Shopping, os locatários de todas as locações ativas do box (sem repetir)
	locatarioNome: (liberadas = null) => ouShopping(
		`(SELECT TRIM(c.NOME) FROM locacao_imoveis li JOIN locacoes l ON l.ID_LOCACAO = li.LIG_ID_LOCACAO JOIN ${publico()}.cad_clie c ON c.CODIGO = l.LIG_ID_LOCATARIO WHERE li.TIPO_IMOVEL = 'B' AND li.LIG_ID_IMOVEL = b.ID_BOX AND l.ATIVO = 'True' ORDER BY l.ID_LOCACAO DESC LIMIT 1)`,
		`(SELECT GROUP_CONCAT(DISTINCT TRIM(c.NOME) ORDER BY sl.ID_LOCACAO DESC SEPARATOR ', ') FROM shp_locacoes_box sb JOIN shp_locacoes sl ON sl.ID_LOCACAO = sb.ID_LOCACAO JOIN ${publico()}.cad_clie c ON c.CODIGO = sl.ID_LOCATARIO WHERE sb.ID_BOX = b.ID_BOX AND sl.ATIVO = 'S'${daEmpresa(liberadas)})`),
	locacaoAtiva: () => `IF(EXISTS(SELECT 1 ${LOC_IMOB})${comShopping() ? ` OR EXISTS(SELECT 1 ${LOC_SHP})` : ''}, 'S', 'N')`,
	contratoAdmAtivo: () => "IF(EXISTS(SELECT 1 FROM contrato_adm ca WHERE ca.TIPO_IMOVEL = 'B' AND ca.LIG_ID_IMOVEL = b.ID_BOX AND ca.ATIVO = 'True'), 'S', 'N')",
	anexos: () => '(SELECT COUNT(*) FROM anexos_box a WHERE a.LIG_ID_BOX = b.ID_BOX)',
	ativo: () => "IF(b.ATIVO = 'True', 'S', 'N')",
};

/** Campos do filtro avançado (liberadas: empresas do usuário, para o locatário das locações do Shopping). */
function campos(liberadas = null) {
	return {
		identificacao: { rotulo: 'Identificação do imóvel', grupo: 'Identificação', tipo: 'texto', sql: 'b.NUMERO' },
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'b.ID_BOX' },
		filial: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'lista', sql: 'b.LIG_ID_FILIAL' },
		// semValor: o padrão da lista compara com 0, e no MySQL 'A' = 0 é verdadeiro
		tipo_admin: { rotulo: 'Tipo de administração', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: SQL.tipo(), semValor: `(${SQL.tipo()} = '')` },
		ativo: { rotulo: 'Ativo', grupo: 'Identificação', tipo: 'sn', sql: SQL.ativo() },
		observacao: { rotulo: 'Observação', grupo: 'Identificação', tipo: 'texto', sql: "COALESCE(b.OBSERVACAO, '')" },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'numero', sql: 'COALESCE(b.CODIGO_EXTERNO, 0)', shopping: true },
		proprietario: { rotulo: 'Proprietário (qualquer um)', grupo: 'Proprietários', tipo: 'texto', sql: `COALESCE(${SQL.proprietarios()}, '')` },
		proprietario_principal: { rotulo: 'Proprietário principal', grupo: 'Proprietários', tipo: 'texto', sql: `COALESCE(${SQL.proprietarioNome()}, '')` },
		qtd_proprietarios: { rotulo: 'Quantidade de proprietários', grupo: 'Proprietários', tipo: 'numero', sql: SQL.qtdProprietarios() },
		locacao_ativa: { rotulo: 'Com contrato de locação ativo', grupo: 'Locação', tipo: 'sn', sql: SQL.locacaoAtiva() },
		locatario: { rotulo: 'Locatário atual', grupo: 'Locação', tipo: 'texto', sql: `COALESCE(${SQL.locatarioNome(liberadas)}, '')` },
		contrato_adm_ativo: { rotulo: 'Com contrato de administração ativo', grupo: 'Locação', tipo: 'sn', sql: SQL.contratoAdmAtivo() },
		valor_locacao: { rotulo: 'Valor sugerido para locação', grupo: 'Valores', tipo: 'numero', sql: 'COALESCE(b.VALOR_LOCACAO_SUGERIDO, 0)' },
		data_alteracao_valor: { rotulo: 'Data da última alteração do valor', grupo: 'Valores', tipo: 'data', sql: 'b.DATA_ALTERACAO_VALOR' },
		valor_ultimo_reajuste: { rotulo: 'Valor do último reajuste', grupo: 'Valores', tipo: 'numero', sql: 'b.VALOR_ULTIMO_REAJUSTE' },
		data_ultimo_reajuste: { rotulo: 'Data do último reajuste', grupo: 'Valores', tipo: 'data', sql: 'b.DATA_ULTIMO_REAJUSTE' },
		area_interna: { rotulo: 'Área interna (m²)', grupo: 'Áreas e coeficientes', tipo: 'numero', sql: 'b.AREA_INTERNA' },
		area_frontal: { rotulo: 'Área frontal (m²)', grupo: 'Áreas e coeficientes', tipo: 'numero', sql: 'b.AREA_FRONTAL' },
		coef_condominio: { rotulo: 'Coeficiente de condomínio', grupo: 'Áreas e coeficientes', tipo: 'numero', sql: 'b.COEF_CONDOMINIO', shopping: true },
		coef_publicidade: { rotulo: 'Coeficiente de publicidade', grupo: 'Áreas e coeficientes', tipo: 'numero', sql: 'b.COEF_PUBLICIDADE', shopping: true },
		coef_chamada_capital: { rotulo: 'Coeficiente de chamada de capital', grupo: 'Áreas e coeficientes', tipo: 'numero', sql: 'b.COEF_CHAMADACAPITAL', shopping: true },
		anexos: { rotulo: 'Quantidade de anexos', grupo: 'Outros', tipo: 'numero', sql: SQL.anexos() },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'b.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'b.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): imovel (identificação + código), empresa,
 * tipo_admin (selo), proprietario (principal + quantos mais), locacao (locatário atual ou "Disponível"),
 * situacao (Ativo/Inativo), codigo e contagem.
 */
function colunas() {
	return {
		imovel: { rotulo: 'Imóvel', grupo: 'Identificação', tipo: 'imovel', fixa: true, padrao: true, dado: 'identificacao', ordem: 'identificacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Identificação', tipo: 'empresa', padrao: true, dado: 'empresa_nome', ordem: 'filial' },
		tipo_admin: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_admin', padrao: true, dado: 'tipo_admin', ordem: 'tipo_admin' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietários', tipo: 'proprietario', padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		locacao: { rotulo: 'Locação', grupo: 'Locação', tipo: 'locacao', padrao: true, dado: 'locatario_nome', ordem: 'locatario' },
		valor_locacao: { rotulo: 'Valor sugerido', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_locacao_sugerido', ordem: 'valor_locacao' },
		ativo: { rotulo: 'Situação', grupo: 'Identificação', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		codigo: { rotulo: 'Cód.', grupo: 'Identificação', tipo: 'codigo', dado: 'codigo', ordem: 'codigo' },
		qtd_proprietarios: { rotulo: 'Proprietários', grupo: 'Proprietários', tipo: 'contagem', dado: 'qtd_proprietarios', ordem: 'qtd_proprietarios' },
		contrato_adm_ativo: { rotulo: 'Contrato de administração ativo', grupo: 'Locação', tipo: 'sn', sql: SQL.contratoAdmAtivo() },
		area_interna: { rotulo: 'Área interna (m²)', grupo: 'Áreas e coeficientes', tipo: 'quantidade', dado: 'area_interna', ordem: 'area_interna' },
		area_frontal: { rotulo: 'Área frontal (m²)', grupo: 'Áreas e coeficientes', tipo: 'quantidade', dado: 'area_frontal', ordem: 'area_frontal' },
		coef_condominio: { rotulo: 'Coef. condomínio', grupo: 'Áreas e coeficientes', tipo: 'coeficiente', sql: 'b.COEF_CONDOMINIO', shopping: true },
		coef_publicidade: { rotulo: 'Coef. publicidade', grupo: 'Áreas e coeficientes', tipo: 'coeficiente', sql: 'b.COEF_PUBLICIDADE', shopping: true },
		coef_chamada_capital: { rotulo: 'Coef. chamada de capital', grupo: 'Áreas e coeficientes', tipo: 'coeficiente', sql: 'b.COEF_CHAMADACAPITAL', shopping: true },
		codigo_externo: { rotulo: 'Código externo', grupo: 'Identificação', tipo: 'numero', sql: 'b.CODIGO_EXTERNO', shopping: true },
		data_alteracao_valor: { rotulo: 'Alteração do valor', grupo: 'Valores', tipo: 'data', sql: dataSql('b.DATA_ALTERACAO_VALOR') },
		valor_ultimo_reajuste: { rotulo: 'Último reajuste (valor)', grupo: 'Valores', tipo: 'moeda', sql: 'b.VALOR_ULTIMO_REAJUSTE' },
		data_ultimo_reajuste: { rotulo: 'Último reajuste (data)', grupo: 'Valores', tipo: 'data', sql: dataSql('b.DATA_ULTIMO_REAJUSTE') },
		anexos: { rotulo: 'Anexos', grupo: 'Outros', tipo: 'contagem', sql: SQL.anexos() },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('b.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('b.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Disponíveis (ativos sem locação ativa)', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'locacao_ativa', operador: 'nao' }] } },
	{ nome: 'Sem tipo de administração', definicao: { op: 'E', itens: [{ campo: 'tipo_admin', operador: 'vazio' }] } },
	{ nome: 'Sem proprietário', definicao: { op: 'E', itens: [{ campo: 'qtd_proprietarios', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com mais de um proprietário', definicao: { op: 'E', itens: [{ campo: 'qtd_proprietarios', operador: 'maior', valor: 1 }] } },
];

/** Campos e colunas de shopping só para quem tem o módulo. */
async function permitido() {
	const shopping = await preparar();
	return (chave, def) => !(def && def.shopping) || shopping;
}

/** Empresas liberadas ao usuário (Colaboradores > Liberação de filial), para o filtro e o formulário. */
async function empresasLiberadas(req) {
	const cond = await filiais.condicao(req, 'FILIAL');
	const linhas = await principal.query(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ${cond} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ filial: Number(l.filial), nome: String(l.nome || '').trim() }));
}

/** GET /imovel/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await empresasLiberadas(req);
		const opcoes = {
			filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })),
			tipo_admin: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })),
		};
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de imóveis:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { preparar, comShopping, campos, colunas, permitido, catalogo, empresasLiberadas, SQL, TIPOS, dataSql, publico };
