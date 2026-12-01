const bancoEmpresa = require('../../../utils/banco_empresa');

/*
 * Expressões SQL, filtro avançado e colunas da grid dos serviços. A listagem é SQL direto sobre publico.cad_serv
 * (apelido "s"); o movimento fica no banco principal (mvto_servicos, ser_orca...).
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');

const CADASTRO = "IF(s.DATA_CADASTRO > '1900-01-01', s.DATA_CADASTRO, NULL)";
const GRUPO_NOME = () => `(SELECT TRIM(g.NOME) FROM ${PUB()}.cad_sgru g WHERE g.CODIGO = s.GRUPO AND s.GRUPO <> 0)`;
const TIPO_NOME = () => `(SELECT CONCAT(TRIM(t.COD_LISTA), ' - ', TRIM(t.DESCRICAO)) FROM ${PUB()}.tipos_serv t WHERE t.CODIGO = s.TIPO_SERV AND s.TIPO_SERV <> 0)`;
const MODELO_NOME = () => `(SELECT TRIM(m.DESCRICAO) FROM ${PUB()}.cad_mode m WHERE m.CODIGO = s.MODELO AND s.MODELO <> 0)`;
const MARCA_NOME = () => `(SELECT TRIM(m.DESCRICAO) FROM ${PUB()}.cad_marc m WHERE m.CODIGO = s.MARCA AND s.MARCA <> 0)`;
// Última venda e quantidade de notas de venda (mvto_servicos tem índice em SERVICO)
const VENDAS = () => `FROM ${PRI()}.mvto_servicos ms JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = ms.CHAVE_MVTO
	JOIN ${PRI()}.transacoes tr ON tr.CODIGO = nf.TRANSACAO AND tr.FILIAL = nf.FILIAL AND tr.TIPO = 'V'
	WHERE ms.SERVICO = s.CODIGO AND COALESCE(nf.CANCELADA, 'N') <> 'S'`;
const ULTIMA_VENDA = () => `(SELECT MAX(nf.DATA_EMISSAO) ${VENDAS()})`;
const FORNECEDORES = () => `(SELECT COUNT(*) FROM ${PRI()}.for_serv fs WHERE fs.SERVICO = s.CODIGO)`;
const PRODUTOS = () => `(SELECT COUNT(DISTINCT cs.PRODUTO) FROM ${PUB()}.com_serv cs WHERE cs.SERVICO = s.CODIGO)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Serviço', tipo: 'numero', sql: 's.CODIGO' },
		descricao: { rotulo: 'Descrição', grupo: 'Serviço', tipo: 'texto', sql: 's.APLICACAO' },
		outro_codigo: { rotulo: 'Outro código', grupo: 'Serviço', tipo: 'texto', sql: 's.OUTRO_COD' },
		ativo: { rotulo: 'Ativo', grupo: 'Serviço', tipo: 'sn', sql: "IF(s.ATIVO = 'N', 'N', 'S')" },
		grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'lista', sql: 's.GRUPO', semValor: '(s.GRUPO IS NULL OR s.GRUPO = 0)' },
		tipo_servico: { rotulo: 'Tipo de serviço', grupo: 'Classificação', tipo: 'lista', sql: 's.TIPO_SERV', semValor: '(s.TIPO_SERV IS NULL OR s.TIPO_SERV = 0)' },
		classificacao: { rotulo: 'Classificação do item (modelos 21 e 22)', grupo: 'Classificação', tipo: 'lista', valorTexto: true, sql: 's.CODIGO_ITEM_DOCUMENTO_FISCAL' },
		modelo: { rotulo: 'Modelo (oficina)', grupo: 'Classificação', tipo: 'lista', sql: 's.MODELO', semValor: '(s.MODELO = 0)' },
		valor: { rotulo: 'Preço de venda', grupo: 'Valores', tipo: 'numero', sql: 's.VALOR' },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Valores', tipo: 'numero', sql: 's.CUSTO_MEDIO' },
		ultimo_custo: { rotulo: 'Último custo', grupo: 'Valores', tipo: 'numero', sql: 's.ULT_CUSTO' },
		garantia: { rotulo: 'Garantia (meses)', grupo: 'Valores', tipo: 'numero', sql: 's.GARANTIA' },
		cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas', tipo: 'data', sql: CADASTRO },
		ultima_venda: { rotulo: 'Data da última venda', grupo: 'Uso', tipo: 'data', sql: ULTIMA_VENDA() },
		vendido: { rotulo: 'Já foi vendido', grupo: 'Uso', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PRI()}.mvto_servicos ms WHERE ms.SERVICO = s.CODIGO), 'S', 'N')` },
		com_fornecedor: { rotulo: 'Tem fornecedor vinculado', grupo: 'Uso', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PRI()}.for_serv fs WHERE fs.SERVICO = s.CODIGO), 'S', 'N')` },
		em_produto: { rotulo: 'Está na estrutura de produtos', grupo: 'Uso', tipo: 'sn', sql: `IF(EXISTS (SELECT 1 FROM ${PUB()}.com_serv cs WHERE cs.SERVICO = s.CODIGO), 'S', 'N')` },
	};
}

/** Colunas da grid. Tipos próprios desenhados no front: servico, situacao. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', grupo: 'Serviço', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		descricao: { rotulo: 'Serviço', grupo: 'Serviço', tipo: 'servico', padrao: true, fixa: true, dado: 'descricao', ordem: 'descricao' },
		grupo: { rotulo: 'Grupo', grupo: 'Classificação', tipo: 'texto', padrao: true, dado: 'grupo_nome', ordem: 'grupo' },
		valor: { rotulo: 'Preço', grupo: 'Valores', tipo: 'moeda', padrao: true, dado: 'valor', ordem: 'valor' },
		ativo: { rotulo: 'Situação', grupo: 'Serviço', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },
		outro_codigo: { rotulo: 'Outro código', grupo: 'Serviço', tipo: 'texto', dado: 'outro_codigo', ordem: 'outro_codigo' },
		tipo_servico: { rotulo: 'Tipo de serviço', grupo: 'Classificação', tipo: 'texto', sql: TIPO_NOME() },
		classificacao: { rotulo: 'Classificação modelos 21/22', grupo: 'Classificação', tipo: 'texto', sql: "NULLIF(s.CODIGO_ITEM_DOCUMENTO_FISCAL, '0000')" },
		modelo: { rotulo: 'Modelo (oficina)', grupo: 'Classificação', tipo: 'texto', sql: MODELO_NOME() },
		marca: { rotulo: 'Marca (oficina)', grupo: 'Classificação', tipo: 'texto', sql: MARCA_NOME() },
		custo_medio: { rotulo: 'Custo médio', grupo: 'Valores', tipo: 'moeda', sql: 's.CUSTO_MEDIO' },
		ultimo_custo: { rotulo: 'Último custo', grupo: 'Valores', tipo: 'moeda', sql: 's.ULT_CUSTO' },
		garantia: { rotulo: 'Garantia (meses)', grupo: 'Valores', tipo: 'numero', sql: 'NULLIF(s.GARANTIA, 0)' },
		cadastro: { rotulo: 'Cadastro', grupo: 'Datas', tipo: 'data', sql: CADASTRO },
		ultima_venda: { rotulo: 'Última venda', grupo: 'Uso', tipo: 'data', sql: ULTIMA_VENDA() },
		fornecedores: { rotulo: 'Fornecedores', grupo: 'Uso', tipo: 'numero', sql: FORNECEDORES() },
		produtos: { rotulo: 'Produtos que usam', grupo: 'Uso', tipo: 'numero', sql: PRODUTOS() },
	};
}

const ORDENACOES = () => ({ codigo: 's.CODIGO', descricao: 's.APLICACAO', grupo: 'grupo_nome', valor: 's.VALOR', ativo: 's.ATIVO', outro_codigo: 's.OUTRO_COD' });

const ATALHOS = [
	{ nome: 'Nunca vendidos', definicao: { op: 'E', itens: [{ campo: 'vendido', operador: 'nao' }] } },
	{ nome: 'Sem preço de venda', definicao: { op: 'E', itens: [{ campo: 'valor', operador: 'igual', valor: 0 }] } },
	{ nome: 'Com garantia', definicao: { op: 'E', itens: [{ campo: 'garantia', operador: 'maior', valor: 0 }] } },
];

module.exports = { PUB, PRI, GRUPO_NOME, TIPO_NOME, MODELO_NOME, MARCA_NOME, campos, colunas, ORDENACOES, ATALHOS };
