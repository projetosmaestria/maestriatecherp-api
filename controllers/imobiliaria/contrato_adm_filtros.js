const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const filiais = require('../../utils/filiais_usuario');

/*
 * Filtro avançado e colunas da grid de Imobiliária > Contratos de administração (controllers/imobiliaria/contrato_adm.js).
 * A listagem é SQL sobre principal.contrato_adm com o apelido "a"; as expressões abaixo usam a.ID_CONTRATO.
 * O imóvel do contrato é um box (TIPO_IMOVEL 'B', como grava o desktop); contratos antigos de sub-box ('S') também
 * aparecem, com a identificação do sub-box.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const publico = () => `${bancoEmpresa.prefixo()}_publico`;
const financeiro = () => `${bancoEmpresa.prefixo()}_financeiro`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const dataValida = (expr) => `(${expr} IS NOT NULL AND ${expr} > '1900-01-01')`;

// Proprietário principal do repasse (sem marcação, o de maior quota)
const ORDEM_PRINCIPAL = "r.PRINCIPAL = 'True' DESC, r.QUOTA DESC, r.ID_CONTROLE";

// Expressões (o apelido da tabela principal é "a")
const SQL = {
	empresa: () => "(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), NULLIF(TRIM(e.NOME_REDUZ), ''), TRIM(e.RAZAO_SOCIAL)) FROM empresas e WHERE e.FILIAL = a.LIG_ID_FILIAL)",
	imovel: () => "IF(a.TIPO_IMOVEL = 'S', (SELECT TRIM(s.IDENTIFICACAO) FROM box_subbox s WHERE s.ID_SUBBOX = a.LIG_ID_IMOVEL), (SELECT TRIM(b.NUMERO) FROM boxes b WHERE b.ID_BOX = a.LIG_ID_IMOVEL))",
	area: () => "IF(a.TIPO_IMOVEL = 'S', (SELECT s.AREA_INTERNA FROM box_subbox s WHERE s.ID_SUBBOX = a.LIG_ID_IMOVEL), (SELECT b.AREA_INTERNA FROM boxes b WHERE b.ID_BOX = a.LIG_ID_IMOVEL))",
	proprietarioCodigo: () => `(SELECT r.LIG_ID_PROPRIETARIO FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO ORDER BY ${ORDEM_PRINCIPAL} LIMIT 1)`,
	proprietarioNome: () => `(SELECT TRIM(f.RAZAO_SOCIAL) FROM contrato_adm_repasse r JOIN ${publico()}.cad_forn f ON f.CODIGO = r.LIG_ID_PROPRIETARIO WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO ORDER BY ${ORDEM_PRINCIPAL} LIMIT 1)`,
	proprietarios: () => `(SELECT GROUP_CONCAT(TRIM(f.RAZAO_SOCIAL) SEPARATOR ', ') FROM contrato_adm_repasse r JOIN ${publico()}.cad_forn f ON f.CODIGO = r.LIG_ID_PROPRIETARIO WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO)`,
	qtdProprietarios: () => '(SELECT COUNT(*) FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO)',
	// Taxa de administração do proprietário principal; menor e maior quando os proprietários têm taxas diferentes
	taxaPrincipal: () => `(SELECT r.PERC_TAXA_ADM FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO ORDER BY ${ORDEM_PRINCIPAL} LIMIT 1)`,
	taxaMinima: () => '(SELECT MIN(r.PERC_TAXA_ADM) FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO)',
	taxaMaxima: () => '(SELECT MAX(r.PERC_TAXA_ADM) FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO)',
	extras: (situacao) => `(SELECT COUNT(*) FROM contrato_adm_extras x WHERE x.LIG_ID_CONTRATO = a.ID_CONTRATO AND x.SITUACAO ${situacao})`,
	movimentos: () => '(SELECT COUNT(*) FROM mvto_contrato_adm m WHERE m.LIG_ID_CONTRATO = a.ID_CONTRATO)',
	anexos: () => '(SELECT COUNT(*) FROM anexos_contrato_adm x WHERE x.LIG_ID_CONTRATO = a.ID_CONTRATO)',
	locatarioNome: () => `(SELECT TRIM(c.NOME) FROM locacao_imoveis li JOIN locacoes l ON l.ID_LOCACAO = li.LIG_ID_LOCACAO JOIN ${publico()}.cad_clie c ON c.CODIGO = l.LIG_ID_LOCATARIO WHERE li.TIPO_IMOVEL = a.TIPO_IMOVEL AND li.LIG_ID_IMOVEL = a.LIG_ID_IMOVEL AND l.ATIVO = 'True' ORDER BY l.ID_LOCACAO DESC LIMIT 1)`,
	locacaoAtiva: () => "IF(EXISTS(SELECT 1 FROM locacao_imoveis li JOIN locacoes l ON l.ID_LOCACAO = li.LIG_ID_LOCACAO WHERE li.TIPO_IMOVEL = a.TIPO_IMOVEL AND li.LIG_ID_IMOVEL = a.LIG_ID_IMOVEL AND l.ATIVO = 'True'), 'S', 'N')",
	itemServico: () => `COALESCE((SELECT TRIM(ls.CODIGO_SERVICO) FROM ${publico()}.lista_servicos ls WHERE ls.CODIGO = a.ITEM_SERVICO), '')`,
	ativo: () => "IF(a.ATIVO = 'True', 'S', 'N')",
	cancelado: () => `IF(${dataValida('a.DATA_CANCELAMENTO')}, 'S', 'N')`,
	duplicado: () => `IF(${dataValida('a.DATA_DUPLICACAO')}, 'S', 'N')`,
	// Situação na grid: C (cancelado), I (inativo), A (ativo)
	situacao: () => `IF(${dataValida('a.DATA_CANCELAMENTO')}, 'C', IF(a.ATIVO = 'True', 'A', 'I'))`,
	diasParaVencer: () => 'DATEDIFF(a.DATA_VIGENCIA_FINAL, CURDATE())',
};

/** Campos do filtro avançado. */
function campos() {
	return {
		codigo: { rotulo: 'Número do contrato', grupo: 'Contrato', tipo: 'numero', sql: 'a.ID_CONTRATO' },
		filial: { rotulo: 'Empresa', grupo: 'Contrato', tipo: 'lista', sql: 'a.LIG_ID_FILIAL' },
		ativo: { rotulo: 'Ativo', grupo: 'Contrato', tipo: 'sn', sql: SQL.ativo() },
		cancelado: { rotulo: 'Cancelado', grupo: 'Contrato', tipo: 'sn', sql: SQL.cancelado() },
		data_cancelamento: { rotulo: 'Data do cancelamento', grupo: 'Contrato', tipo: 'data', sql: 'a.DATA_CANCELAMENTO' },
		duplicado: { rotulo: 'Já duplicado (renovado)', grupo: 'Contrato', tipo: 'sn', sql: SQL.duplicado() },
		data_duplicacao: { rotulo: 'Data da duplicação', grupo: 'Contrato', tipo: 'data', sql: 'a.DATA_DUPLICACAO' },
		aluguel_garantido: { rotulo: 'Aluguel garantido', grupo: 'Contrato', tipo: 'sn', sql: "IF(a.ALUGUEL_GARANTIDO = 'S', 'S', 'N')" },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', sql: 'a.DATA_VIGENCIA_INICIAL' },
		vigencia_final: { rotulo: 'Fim da vigência', grupo: 'Vigência', tipo: 'data', sql: 'a.DATA_VIGENCIA_FINAL' },
		dias_para_vencer: { rotulo: 'Dias para o fim da vigência', grupo: 'Vigência', tipo: 'numero', sql: SQL.diasParaVencer() },
		duracao: { rotulo: 'Duração (anos)', grupo: 'Vigência', tipo: 'numero', sql: 'a.DURACAO_CONTRATO' },
		imovel: { rotulo: 'Imóvel (identificação)', grupo: 'Imóvel', tipo: 'texto', sql: `COALESCE(${SQL.imovel()}, '')` },
		imovel_codigo: { rotulo: 'Código do imóvel', grupo: 'Imóvel', tipo: 'numero', sql: 'a.LIG_ID_IMOVEL' },
		area: { rotulo: 'Área interna do imóvel (m²)', grupo: 'Imóvel', tipo: 'numero', sql: `COALESCE(${SQL.area()}, 0)` },
		locacao_ativa: { rotulo: 'Imóvel com contrato de locação ativo', grupo: 'Imóvel', tipo: 'sn', sql: SQL.locacaoAtiva() },
		locatario: { rotulo: 'Locatário atual do imóvel', grupo: 'Imóvel', tipo: 'texto', sql: `COALESCE(${SQL.locatarioNome()}, '')` },
		proprietario: { rotulo: 'Proprietário (qualquer um)', grupo: 'Proprietários', tipo: 'texto', sql: `COALESCE(${SQL.proprietarios()}, '')` },
		proprietario_principal: { rotulo: 'Proprietário principal', grupo: 'Proprietários', tipo: 'texto', sql: `COALESCE(${SQL.proprietarioNome()}, '')` },
		qtd_proprietarios: { rotulo: 'Quantidade de proprietários', grupo: 'Proprietários', tipo: 'numero', sql: SQL.qtdProprietarios() },
		taxa_adm: { rotulo: 'Taxa de administração do principal (%)', grupo: 'Valores', tipo: 'numero', sql: `COALESCE(${SQL.taxaPrincipal()}, 0)` },
		taxa_adm_zerada: { rotulo: 'Algum proprietário com taxa de administração zerada', grupo: 'Valores', tipo: 'sn', sql: "IF(EXISTS(SELECT 1 FROM contrato_adm_repasse r WHERE r.LIG_ID_CONTRATO = a.ID_CONTRATO AND r.PERC_TAXA_ADM = 0), 'S', 'N')" },
		perc_taxa_adm13: { rotulo: '% taxa de administração do 13º', grupo: 'Valores', tipo: 'numero', sql: 'a.PERC_TAXA_ADM13' },
		valor_aluguel: { rotulo: 'Valor do aluguel', grupo: 'Valores', tipo: 'numero', sql: 'a.VALOR_ALUGUEL' },
		extras_abertos: { rotulo: 'Lançamentos extras em aberto ou em prévia', grupo: 'Movimento', tipo: 'numero', sql: SQL.extras("IN ('A', 'P')") },
		extras_faturados: { rotulo: 'Lançamentos extras faturados', grupo: 'Movimento', tipo: 'numero', sql: SQL.extras("= 'F'") },
		movimentos: { rotulo: 'Lançamentos nas ordens de repasse', grupo: 'Movimento', tipo: 'numero', sql: SQL.movimentos() },
		item_servico: { rotulo: 'Item da lista de serviços (ex.: 17.12)', grupo: 'Nota de serviço', tipo: 'texto', sql: SQL.itemServico() },
		sem_item_servico: { rotulo: 'Sem item da lista de serviços', grupo: 'Nota de serviço', tipo: 'sn', sql: "IF(COALESCE(a.ITEM_SERVICO, 0) = 0, 'S', 'N')" },
		anexos: { rotulo: 'Quantidade de anexos', grupo: 'Outros', tipo: 'numero', sql: SQL.anexos() },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: 'a.DATA_CADASTRO' },
		data_alteracao: { rotulo: 'Data da última alteração', grupo: 'Datas', tipo: 'data', sql: 'a.DATA_ALTERACAO' },
	};
}

/*
 * Colunas da grid. Tipos próprios da tela (desenhados no front): contrato (número + cadastro), imovel (identificação
 * + área), empresa, proprietario (principal + quantos mais), vigencia (período com selo de vencido/a vencer),
 * taxa (taxa do principal, ou faixa quando diferem), situacao_contrato (Ativo/Inativo/Cancelado), codigo e contagem.
 */
function colunas() {
	return {
		contrato: { rotulo: 'Contrato', grupo: 'Contrato', tipo: 'contrato', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
		imovel: { rotulo: 'Imóvel', grupo: 'Imóvel', tipo: 'imovel', padrao: true, dado: 'imovel_nome', ordem: 'imovel' },
		proprietario: { rotulo: 'Proprietário', grupo: 'Proprietários', tipo: 'proprietario', padrao: true, dado: 'proprietario_nome', ordem: 'proprietario' },
		vigencia: { rotulo: 'Vigência', grupo: 'Vigência', tipo: 'vigencia', padrao: true, dado: 'vigencia_final', ordem: 'vigencia_final' },
		valor_aluguel: { rotulo: 'Aluguel', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor_aluguel', ordem: 'valor_aluguel' },
		taxa: { rotulo: 'Taxa adm.', grupo: 'Valores', tipo: 'taxa', padrao: true, dado: 'taxa_principal', ordem: 'taxa' },
		situacao: { rotulo: 'Situação', grupo: 'Contrato', tipo: 'situacao_contrato', padrao: true, dado: 'situacao', ordem: 'situacao' },
		empresa: { rotulo: 'Empresa', grupo: 'Contrato', tipo: 'empresa', dado: 'empresa_nome', ordem: 'filial' },
		aluguel_garantido: { rotulo: 'Aluguel garantido', grupo: 'Contrato', tipo: 'sn', dado: 'aluguel_garantido', ordem: 'aluguel_garantido' },
		qtd_proprietarios: { rotulo: 'Proprietários', grupo: 'Proprietários', tipo: 'contagem', dado: 'qtd_proprietarios', ordem: 'qtd_proprietarios' },
		vigencia_inicial: { rotulo: 'Início da vigência', grupo: 'Vigência', tipo: 'data', dado: 'vigencia_inicial', ordem: 'vigencia_inicial' },
		duracao: { rotulo: 'Duração (anos)', grupo: 'Vigência', tipo: 'numero', dado: 'duracao', ordem: 'duracao' },
		perc_taxa_adm13: { rotulo: '% taxa adm. 13º', grupo: 'Valores', tipo: 'quantidade', sql: 'a.PERC_TAXA_ADM13' },
		area: { rotulo: 'Área interna (m²)', grupo: 'Imóvel', tipo: 'quantidade', sql: `COALESCE(${SQL.area()}, 0)` },
		locatario: { rotulo: 'Locatário atual', grupo: 'Imóvel', tipo: 'texto', sql: `COALESCE(${SQL.locatarioNome()}, '')` },
		extras_abertos: { rotulo: 'Extras em aberto', grupo: 'Movimento', tipo: 'contagem', sql: SQL.extras("IN ('A', 'P')") },
		movimentos: { rotulo: 'Lançamentos de repasse', grupo: 'Movimento', tipo: 'contagem', sql: SQL.movimentos() },
		item_servico: { rotulo: 'Item da lista de serviços', grupo: 'Nota de serviço', tipo: 'texto', sql: SQL.itemServico() },
		anexos: { rotulo: 'Anexos', grupo: 'Outros', tipo: 'contagem', sql: SQL.anexos() },
		data_cancelamento: { rotulo: 'Cancelamento', grupo: 'Contrato', tipo: 'data', sql: dataSql('a.DATA_CANCELAMENTO') },
		data_duplicacao: { rotulo: 'Duplicação', grupo: 'Contrato', tipo: 'data', sql: dataSql('a.DATA_DUPLICACAO') },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: dataSql('a.DATA_CADASTRO') },
		data_alteracao: { rotulo: 'Última alteração', grupo: 'Datas', tipo: 'data', sql: dataSql('a.DATA_ALTERACAO') },
	};
}

// Filtros prontos
const ATALHOS = [
	{ nome: 'Ativos que vencem nos próximos 90 dias', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'dias_para_vencer', operador: 'entre', valor: [0, 90] }] } },
	{ nome: 'Ativos com a vigência vencida', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'dias_para_vencer', operador: 'menor', valor: 0 }] } },
	{ nome: 'Com lançamentos extras em aberto', definicao: { op: 'E', itens: [{ campo: 'extras_abertos', operador: 'maior', valor: 0 }] } },
	{ nome: 'Com proprietário de taxa zerada', definicao: { op: 'E', itens: [{ campo: 'taxa_adm_zerada', operador: 'sim' }] } },
	{ nome: 'Ativos sem item da lista de serviços', definicao: { op: 'E', itens: [{ campo: 'ativo', operador: 'sim' }, { campo: 'sem_item_servico', operador: 'sim' }] } },
];

/** Todos os campos e colunas valem para quem consulta a tela (a permissão é a da tela, 448.01). */
async function permitido() {
	return () => true;
}

/** Empresas liberadas ao usuário (Colaboradores > Liberação de filial), para o filtro e o formulário. */
async function empresasLiberadas(req) {
	const cond = await filiais.condicao(req, 'FILIAL');
	const linhas = await principal.query(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ${cond} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ filial: Number(l.filial), nome: String(l.nome || '').trim() }));
}

/** GET /contrato_adm/filtros — campos, operadores, opções das listas e filtros prontos. */
async function catalogo(req, res) {
	try {
		const empresas = await empresasLiberadas(req);
		const opcoes = { filial: empresas.map((e) => ({ valor: e.filial, texto: `${e.filial} - ${e.nome}` })) };
		const lista = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de contratos de administração:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, empresasLiberadas, SQL, dataSql, dataValida, publico, financeiro, ORDEM_PRINCIPAL };
