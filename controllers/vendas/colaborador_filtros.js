const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const { catalogoPublico } = require('../../utils/filtro_avancado');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid da listagem de Cadastros > Colaboradores (GET /colaborador, Sequelize sobre
 * cad_vend com o apelido "cad_vend"). Sem senha, credenciais nem dados de recursos humanos (salário, banco, PIX,
 * CTPS, CNH, nascimento): esses campos ficam fora da grid, do filtro e da exportação.
 * Mantenha CAMPOS e COLUNAS alinhados ao incluir campos no cadastro.
 */

const P = () => bancoEmpresa.banco('principal');
const consultar = (sql) => publico.query(sql, { type: QueryTypes.SELECT });

const TIPOS = { V: 'Vendedor', F: 'Funcionário', I: 'Indicação', T: 'Técnico', P: 'Professor' };
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const casos = (coluna, mapa) => `CASE ${coluna} ${Object.entries(mapa).map(([v, t]) => `WHEN '${v}' THEN '${t}'`).join(' ')} ELSE NULL END`;
const dataSql = (expr) => `IF(${expr} > '1900-01-01', DATE_FORMAT(${expr}, '%Y-%m-%d'), NULL)`;
const digitosSql = (c) => `REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(${c}, '(', ''), ')', ''), '-', ''), ' ', ''), '.', '')`;

// Movimento do colaborador (pelo código da linha)
const CLIENTES = () => '(SELECT COUNT(*) FROM cad_clie c WHERE c.VENDEDOR = cad_vend.CODIGO)';
const ULTIMA_VENDA = () => `(SELECT MAX(n.DATA_SAIDA_ENTRADA) FROM ${P()}.cad_nf n WHERE n.VEND1 = cad_vend.CODIGO AND n.CLI_FOR = 'C')`;
const FILIAIS = () => `(SELECT COUNT(DISTINCT uf.LIG_ID_FILIAL) FROM ${P()}.usuario_filial uf JOIN ${P()}.empresas e ON e.FILIAL = uf.LIG_ID_FILIAL WHERE uf.LIG_ID_USUARIO = cad_vend.CODIGO)`;
const PERMISSOES = () => `(SELECT COUNT(*) FROM ${P()}.permissoes p WHERE p.VENDEDOR = cad_vend.CODIGO)`;
const nomeEm = (tabela, coluna, chave = 'CODIGO', campo = 'NOME') => `(SELECT TRIM(x.${campo}) FROM ${P()}.${tabela} x WHERE x.${chave} = ${coluna} AND ${coluna} > 0)`;

function campos() {
	return {
		codigo: { rotulo: 'Código', grupo: 'Identificação', tipo: 'numero', sql: 'cad_vend.CODIGO' },
		nome: { rotulo: 'Nome / razão social', grupo: 'Identificação', tipo: 'texto', sql: 'cad_vend.NOME' },
		apelido: { rotulo: 'Apelido (usuário)', grupo: 'Identificação', tipo: 'texto', sql: 'cad_vend.APELIDO' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'lista', valorTexto: true, sql: 'cad_vend.TIPO' },
		cpf: { rotulo: 'CPF / CNPJ', grupo: 'Identificação', tipo: 'texto', normalizar: 'documento', sql: digitosSql('cad_vend.CPF') },
		funcao: { rotulo: 'Função', grupo: 'Identificação', tipo: 'texto', sql: 'cad_vend.FUNCAO' },
		ativo: { rotulo: 'Ativo', grupo: 'Situação e acesso', tipo: 'sn', sql: 'cad_vend.ATIVO' },
		acesso: { rotulo: 'Acesso ao sistema', grupo: 'Situação e acesso', tipo: 'sn', sql: 'cad_vend.ACESSO' },
		supervisor: { rotulo: 'Supervisor', grupo: 'Situação e acesso', tipo: 'sn', sql: 'cad_vend.SUPERVISOR' },
		bloqueado: { rotulo: 'Bloqueado', grupo: 'Situação e acesso', tipo: 'sn', sql: 'cad_vend.BLOQUEADO' },
		comissionado: { rotulo: 'Comissionado', grupo: 'Situação e acesso', tipo: 'sn', sql: 'cad_vend.COMISSIONADO' },
		mobile: { rotulo: 'Usa o aplicativo (móbile)', grupo: 'Situação e acesso', tipo: 'sn', sql: 'cad_vend.MOBILE' },
		integracao: { rotulo: 'Usuário de integração da API', grupo: 'Situação e acesso', tipo: 'sn', sql: "IFNULL(cad_vend.INTEGRACAO, 'N')", ajuda: 'Colaboradores criados em Parâmetros > Parâmetros da API para os tokens de integração (não fazem login).' },
		contador: { rotulo: 'Contador', grupo: 'Situação e acesso', tipo: 'sn', sql: "IF(cad_vend.TIPO_ACESSO = 'CONTADOR', 'S', 'N')", ajuda: 'Colaboradores marcados em Mais ações > Acesso do contador.' },
		acesso_valido_ate: { rotulo: 'Acesso do contador até', grupo: 'Situação e acesso', tipo: 'data', sql: 'cad_vend.ACESSO_VALIDO_ATE' },
		grupo_usuario: { rotulo: 'Grupo de usuário', grupo: 'Situação e acesso', tipo: 'lista', sql: 'cad_vend.GRUPO_USUARIO_ID', semValor: '(COALESCE(cad_vend.GRUPO_USUARIO_ID, 0) = 0)' },
		get filiais() { return { rotulo: 'Empresas liberadas (quantidade)', grupo: 'Situação e acesso', tipo: 'numero', sql: FILIAIS() }; },
		get permissoes() { return { rotulo: 'Permissões (quantidade)', grupo: 'Situação e acesso', tipo: 'numero', sql: PERMISSOES() }; },
		telefone: { rotulo: 'Telefone', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: digitosSql('cad_vend.TELEFONE') },
		celular: { rotulo: 'Celular', grupo: 'Contato e endereço', tipo: 'texto', normalizar: 'digitos', sql: digitosSql('cad_vend.CELULAR') },
		email: { rotulo: 'E-mail', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_vend.EMAIL' },
		cidade: { rotulo: 'Cidade', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_vend.CIDADE' },
		estado: { rotulo: 'UF', grupo: 'Contato e endereço', tipo: 'lista', valorTexto: true, sql: 'cad_vend.ESTADO' },
		bairro: { rotulo: 'Bairro', grupo: 'Contato e endereço', tipo: 'texto', sql: 'cad_vend.BAIRRO' },
		centro_custo: { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_vend.DEPART', semValor: '(cad_vend.DEPART = 0)' },
		departamento: { rotulo: 'Departamento', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_vend.DEPARTAMENTO_ID', semValor: '(COALESCE(cad_vend.DEPARTAMENTO_ID, 0) = 0)' },
		setor: { rotulo: 'Setor no orçamento', grupo: 'Vínculos', tipo: 'lista', sql: 'cad_vend.SETOR', semValor: '(cad_vend.SETOR = 0)' },
		// Tabelas de preço liberadas ao colaborador (tabprecos_vendedor): "é um destes" quando tem ao menos uma
		tabelas_preco: {
			rotulo: 'Tabelas de preço liberadas', grupo: 'Vínculos', tipo: 'lista',
			sql: '(SELECT MIN(tv.COD_TABELA) FROM tabprecos_vendedor tv WHERE tv.VENDEDOR = cad_vend.CODIGO)',
			emLista: (valores) => `EXISTS (SELECT 1 FROM tabprecos_vendedor tv WHERE tv.VENDEDOR = cad_vend.CODIGO AND tv.COD_TABELA IN (${valores}))`,
			semValor: 'NOT EXISTS (SELECT 1 FROM tabprecos_vendedor tv WHERE tv.VENDEDOR = cad_vend.CODIGO)',
		},
		get clientes() { return { rotulo: 'Clientes na carteira (quantidade)', grupo: 'Movimento', tipo: 'numero', sql: CLIENTES() }; },
		get ultima_venda() { return { rotulo: 'Última nota de venda', grupo: 'Movimento', tipo: 'data', sql: ULTIMA_VENDA() }; },
		data_cadastro: { rotulo: 'Data de cadastro', grupo: 'Datas e observações', tipo: 'data', sql: 'cad_vend.DATA_CADASTRO' },
		data_ativacao: { rotulo: 'Data de ativação', grupo: 'Datas e observações', tipo: 'data', sql: 'cad_vend.DATA_ATIVACAO' },
		observacoes: { rotulo: 'Observações', grupo: 'Datas e observações', tipo: 'texto', sql: 'CONVERT(cad_vend.OBSERVACOES USING utf8)' },
		projuris_id: { projuris: true,
			rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(cad_vend.PROJURIS_ID), '0'), '')",
			ajuda: 'Usuário do ProJuris ligado ao colaborador. Vazio: sem vínculo.',
		},
		xkeychat_atendente: { rotulo: 'Tem atendente no MaestriaTech Chat', grupo: 'Integração', tipo: 'sn', sql: "IF(IFNULL(CONVERT(cad_vend.HELENA_ID USING utf8), '') <> '', 'S', 'N')" },
		xkeychat_carteira: { rotulo: 'Tem carteira no MaestriaTech Chat', grupo: 'Integração', tipo: 'sn', sql: "IF(IFNULL(CONVERT(cad_vend.CARTEIRA_HELENA_ID USING utf8), '') <> '', 'S', 'N')" },
	};
}

/* Colunas da grid. Tipos próprios da tela (desenhados no front): colaborador, tipo_colab, telefone, cidade, acesso, situacao. */
function colunas() {
	return {
		codigo: { rotulo: 'Cód.', tipo: 'numero', padrao: true, dado: 'codigo', ordem: 'codigo' },
		colaborador: { rotulo: 'Colaborador', grupo: 'Identificação', tipo: 'colaborador', fixa: true, padrao: true, dado: 'nome', ordem: 'nome' },
		tipo: { rotulo: 'Tipo', grupo: 'Identificação', tipo: 'tipo_colab', padrao: true, dado: 'tipo', ordem: 'tipo' },
		cpf: { rotulo: 'CPF / CNPJ', grupo: 'Identificação', tipo: 'texto', padrao: true, dado: 'cpf', ordem: 'cpf' },
		telefone: { rotulo: 'Telefone', grupo: 'Contato e endereço', tipo: 'telefone', padrao: true, dado: 'telefone', ordem: 'telefone' },
		cidade: { rotulo: 'Cidade', grupo: 'Contato e endereço', tipo: 'cidade', padrao: true, dado: 'cidade', ordem: 'cidade' },
		acesso: { rotulo: 'Acesso', grupo: 'Situação e acesso', tipo: 'acesso', padrao: true, dado: 'acesso', ordem: 'acesso' },
		ativo: { rotulo: 'Situação', grupo: 'Situação e acesso', tipo: 'situacao', padrao: true, dado: 'ativo', ordem: 'ativo' },

		apelido: { rotulo: 'Apelido (usuário)', grupo: 'Identificação', tipo: 'texto', dado: 'apelido', ordem: 'apelido' },
		funcao: { rotulo: 'Função', grupo: 'Identificação', tipo: 'texto', sql: "NULLIF(TRIM(cad_vend.FUNCAO), '')" },
		rg: { rotulo: 'RG / IE', grupo: 'Identificação', tipo: 'texto', dado: 'rg', ordem: 'rg' },
		celular: { rotulo: 'Celular', grupo: 'Contato e endereço', tipo: 'telefone', dado: 'celular', ordem: 'celular' },
		email: { rotulo: 'E-mail', grupo: 'Contato e endereço', tipo: 'texto', dado: 'email', ordem: 'email' },
		bairro: { rotulo: 'Bairro', grupo: 'Contato e endereço', tipo: 'texto', dado: 'bairro', ordem: 'bairro' },
		supervisor: { rotulo: 'Supervisor', grupo: 'Situação e acesso', tipo: 'sn', dado: 'supervisor', ordem: 'supervisor' },
		bloqueado: { rotulo: 'Bloqueado', grupo: 'Situação e acesso', tipo: 'sn', sql: "IF(cad_vend.BLOQUEADO = 'S', 'S', 'N')" },
		integracao: { rotulo: 'Usuário de integração', grupo: 'Situação e acesso', tipo: 'sn', sql: "IF(cad_vend.INTEGRACAO = 'S', 'S', 'N')" },
		contador: { rotulo: 'Contador', grupo: 'Situação e acesso', tipo: 'sn', sql: "IF(cad_vend.TIPO_ACESSO = 'CONTADOR', 'S', 'N')" },
		acesso_valido_ate: { rotulo: 'Acesso do contador até', grupo: 'Situação e acesso', tipo: 'data', sql: dataSql('cad_vend.ACESSO_VALIDO_ATE') },
		comissionado: { rotulo: 'Comissionado', grupo: 'Situação e acesso', tipo: 'sn', dado: 'comissionado', ordem: 'comissionado' },
		get grupo_usuario() { return { rotulo: 'Grupo de usuário', grupo: 'Situação e acesso', tipo: 'texto', sql: nomeEm('grupo_usuario', 'cad_vend.GRUPO_USUARIO_ID', 'ID', 'DESCRICAO') }; },
		get filiais() { return { rotulo: 'Empresas liberadas', grupo: 'Situação e acesso', tipo: 'quantidade', sql: FILIAIS() }; },
		get centro_custo() { return { rotulo: 'Centro de custo', grupo: 'Vínculos', tipo: 'texto', sql: nomeEm('centro_custo', 'cad_vend.DEPART') }; },
		get departamento() { return { rotulo: 'Departamento', grupo: 'Vínculos', tipo: 'texto', sql: nomeEm('departamento', 'cad_vend.DEPARTAMENTO_ID', 'ID', 'DESCRICAO') }; },
		tabelas_preco: { rotulo: 'Tabelas de preço', grupo: 'Vínculos', tipo: 'texto', ordem: false, sql: "(SELECT GROUP_CONCAT(TRIM(t.DESCRICAO) ORDER BY t.DESCRICAO SEPARATOR ', ') FROM tabprecos_vendedor tv JOIN tab_precos t ON t.CODIGO = tv.COD_TABELA WHERE tv.VENDEDOR = cad_vend.CODIGO)" },
		get clientes() { return { rotulo: 'Clientes na carteira', grupo: 'Movimento', tipo: 'quantidade', sql: CLIENTES() }; },
		get ultima_venda() { return { rotulo: 'Última nota de venda', grupo: 'Movimento', tipo: 'data', sql: dataSql(ULTIMA_VENDA()) }; },
		data_cadastro: { rotulo: 'Cadastro', grupo: 'Datas e observações', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
		data_ativacao: { rotulo: 'Ativação', grupo: 'Datas e observações', tipo: 'data', dado: 'data_ativacao', ordem: 'data_ativacao' },
		projuris_id: { projuris: true, rotulo: 'Código no ProJuris', grupo: 'Integração', tipo: 'texto', sql: "NULLIF(NULLIF(TRIM(cad_vend.PROJURIS_ID), '0'), '')" },
		xkeychat_atendente: { rotulo: 'Atendente no MaestriaTech Chat', grupo: 'Integração', tipo: 'sn', sql: "IF(IFNULL(CONVERT(cad_vend.HELENA_ID USING utf8), '') <> '', 'S', 'N')" },
	};
}

const ATALHOS = [
	{ nome: 'Com acesso ao sistema', definicao: { op: 'E', itens: [{ campo: 'acesso', operador: 'sim' }, { campo: 'ativo', operador: 'sim' }] } },
	{ nome: 'Com acesso e sem empresa liberada', definicao: { op: 'E', itens: [{ campo: 'acesso', operador: 'sim' }, { campo: 'ativo', operador: 'sim' }, { campo: 'filiais', operador: 'igual', valor: 0 }] } },
	{ nome: 'Supervisores', definicao: { op: 'E', itens: [{ campo: 'supervisor', operador: 'sim' }] } },
	{ nome: 'Contadores', definicao: { op: 'E', itens: [{ campo: 'contador', operador: 'sim' }] } },
	{ nome: 'Bloqueados', definicao: { op: 'E', itens: [{ campo: 'bloqueado', operador: 'sim' }] } },
	{ nome: 'Vendedores sem nota de venda há mais de 90 dias', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['V'] }, { campo: 'ativo', operador: 'sim' }, { campo: 'ultima_venda', operador: 'mais_de_dias', valor: 90 }] } },
	{ nome: 'Cadastrados nos últimos 30 dias', definicao: { op: 'E', itens: [{ campo: 'data_cadastro', operador: 'ultimos_dias', valor: 30 }] } },
];

/** Todos os campos valem, menos o código no ProJuris sem a integração ligada (utils/projuris_campo.js). */
async function permitido(req) {
	return require('../../utils/projuris_campo').permitido(req);
}

const doMapa = (mapa) => Object.entries(mapa).map(([valor, texto]) => ({ valor, texto }));

/** GET /colaborador/filtros */
async function catalogo(req, res) {
	try {
		const lista = (sql) => consultar(sql).catch(() => []);
		const [grupos, centros, departamentos, setores, tabelas] = await Promise.all([
			lista(`SELECT ID valor, TRIM(DESCRICAO) texto FROM ${P()}.grupo_usuario WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`),
			lista(`SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(NOME), ' (inativo)'), TRIM(NOME)) texto FROM ${P()}.centro_custo WHERE TRIM(NOME) <> '' ORDER BY ATIVO = 'N', NOME`),
			lista(`SELECT ID valor, TRIM(DESCRICAO) texto FROM ${P()}.departamento WHERE TRIM(DESCRICAO) <> '' ORDER BY DESCRICAO`),
			lista(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}.setores WHERE TRIM(NOME) <> '' ORDER BY NOME`),
			lista("SELECT CODIGO valor, IF(ATIVO = 'N', CONCAT(TRIM(DESCRICAO), ' (inativa)'), TRIM(DESCRICAO)) texto FROM tab_precos WHERE TRIM(DESCRICAO) <> '' ORDER BY ATIVO = 'N', DESCRICAO"),
		]);
		const opcoes = {
			tipo: doMapa(TIPOS), estado: UFS.map((uf) => ({ valor: uf, texto: uf })),
			grupo_usuario: grupos, centro_custo: centros, departamento: departamentos, setor: setores, tabelas_preco: tabelas,
		};
		const campos_ = catalogoPublico(campos(), await permitido(req))
			.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
			.filter((c) => c.tipo !== 'lista' || (c.opcoes && c.opcoes.length));
		res.json({ campos: campos_, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros de colaboradores:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, TIPOS };
