const Op = require('sequelize').Op;
const FornecedorService = require('../../services/compras/fornecedor');
const Permissoes = require('../../models/vendas/permissoes');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { emUso, referenciaBloqueada, PRINCIPAL } = require('../../utils/usos');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosFornecedor = require('./fornecedor_filtros');
const publico = require('../../databases/sq_publico');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const parametrosCliente = require('../../utils/parametros_cliente');
const { QueryTypes } = require('sequelize');
const contatos = require('./fornecedor_contatos');
const opcaoSimples = require('../../utils/opcao_simples_ibscbs');
const documentos = require('../../utils/documentos');
const datafreteCampo = require('../../utils/datafrete_campo');
const modulos = require('../../utils/modulos_cliente');

// Permissões de Cadastros > Colaboradores > Configurar Permissões > Cadastros > 002 - Fornecedores
const PERMISSAO_NOVO = '002.02';
const PERMISSAO_ALTERAR = '002.03';
const PERMISSAO_EXCLUIR = '002.04';
const PERMISSAO_CONTATOS = '002.06'; // o desktop conferia a 002.05 (Relatórios) por engano

// "Visual. forn. tipo ...": tipos de atividade (ATIV_EMPR) que o colaborador pode ver
const PERMISSOES_TIPO = {
	'002.12': ['D'],           // Distribuidora
	'002.13': ['I'],           // Indústria
	'002.14': ['O'],           // O.N.G.
	'002.15': ['M', 'E', 'F'], // Governamental (municipal, estadual, federal)
	'002.16': ['P'],           // Prestadora de serviços
	'002.17': ['R'],           // Revendedora
	'002.18': ['U'],           // (Outro)
};

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_forn',
	entidade: 'Fornecedor',
	rotulos: {
		razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', fis_jur: 'Pessoa', cnpj: 'CNPJ/CPF', inscricao: 'Inscrição estadual',
		regime_tribut: 'Regime tributário', ativ_empr: 'Atividade', ativo: 'Situação', contrib: 'Contribuinte de ICMS', suframa: 'SUFRAMA',
		telefone: 'Telefone', celular: 'Celular', fax: 'Fax', toll_free: '0800', email: 'E-mail', endereco: 'Logradouro', numero: 'Número',
		complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', pais: 'País', cep: 'CEP', cod_cidade_ibge: 'Código IBGE',
		observacoes: 'Observações', observacoes2: 'Observações 2', cnae: 'Atividade (CNAE)', transportadora_id: 'Transportadora',
		rede_grupo_id: 'Rede/grupo', depart_id: 'Centro de custo', centro_custo_id: 'Plano financeiro', projeto_id: 'Projeto',
		atividade_id: 'Atividade do projeto', cliente_copia_id: 'Cliente cópia', banco: 'Banco', agencia: 'Agência', conta: 'Conta',
		nome_titular_conta: 'Titular da conta', chave_pix: 'Chave PIX', prazo_entrega_estado: 'Prazos de entrega por UF',
		marketplace: 'IDs nos marketplaces', transportadora_mercos: 'IDs no Mercos', contatos: 'Contatos',
		opcao_simples_ibscbs: opcaoSimples.ROTULO, datafrete_id: datafreteCampo.ROTULO,
		agrup_chamadacap: 'Agrupa os imóveis na chamada de capital',
	},
};
// Bancos do cliente que também guardam o código do fornecedor (as tabelas sem prefixo ficam no _publico)
const FINANCEIRO = bancoEmpresa.banco('financeiro');
const PRODUCAO = bancoEmpresa.banco('producao');
const SPED = bancoEmpresa.banco('sped_efd');
const soma = (...consultas) => `SELECT ${consultas.map((c) => `(${c})`).join(' + ')} qtd`;

// Movimentos e cadastros que usam o fornecedor (também como transportadora): com algum deles o
// fornecedor não pode ser excluído, o caminho é inativar. O SAX desktop grava 0 para "sem vínculo".
const USOS = () => [
	{ nome: 'conta(s) a pagar', sql: soma(`SELECT COUNT(*) FROM ${FINANCEIRO}.ct_pagar WHERE FORNECEDOR = :codigo`, `SELECT COUNT(*) FROM ${FINANCEIRO}.ct_pagar WHERE FORNECEDOR_CREDITO_ID = :codigo AND FORNECEDOR <> :codigo`) },
	{ nome: 'crédito(s) de fornecedor', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.cred_forn WHERE FORNECEDOR = :codigo` },
	{ nome: 'cheque(s)', sql: soma(`SELECT COUNT(*) FROM ${FINANCEIRO}.cheques WHERE FORNEC_PAGO = :codigo`, `SELECT COUNT(*) FROM ${FINANCEIRO}.che_emit WHERE FORNECEDOR = :codigo`, `SELECT COUNT(*) FROM ${FINANCEIRO}.desc_cheques WHERE FORNECEDOR = :codigo`) },
	{ nome: 'desconto(s) de duplicata', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.desc_duplic WHERE FORNECEDOR = :codigo` },
	{ nome: 'antecipação(ões) de cartão', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.antec_cartao WHERE FORNEC_PAG = :codigo OR FORNECEDOR_DESMEMBRAMENTO = :codigo` },
	{ nome: 'transação(ões) de pagamento', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.transacao_pgto WHERE FORNECEDOR_ID = :codigo` },
	{ nome: 'conta(s) movimento (conciliadora)', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_mvto WHERE FORNECEDOR_CONCILIADORA_ID = :codigo` },
	{ nome: 'tipo(s) de recebimento', sql: soma(`SELECT COUNT(*) FROM ${FINANCEIRO}.tip_rece WHERE FORNEC_TAR = :codigo`, `SELECT COUNT(*) FROM ${FINANCEIRO}.tipo_recebimento_forneced_split WHERE FORNECEDOR_ID = :codigo`) },
	{ nome: 'rateio(s) no banco de tipo de recebimento', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.tipo_recebimento_rateio WHERE FORNECEDOR_ID = :codigo` },
	{ nome: 'regra(s) de extrato bancário', sql: 'SELECT COUNT(*) qtd FROM cad_extratobanco_texto WHERE FORNECEDOR_ID = :codigo' },
	{ nome: 'lançamento(s) de conta corrente', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.lancamento_conta_corrente WHERE FORNECEDOR_TRANSPORTADOR_ID = :codigo` },
	{ nome: 'pedido(s) de compra', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_comp WHERE FORNECEDOR = :codigo OR TRANSPORTADORA = :codigo` },
	{ nome: 'cotação(ões) de compra', sql: `SELECT COUNT(DISTINCT COTACAO) qtd FROM (SELECT COTACAO FROM ${PRINCIPAL}.for_cota WHERE FORNECEDOR = :codigo UNION SELECT COTACAO FROM ${PRINCIPAL}.valor_cota WHERE FORNECEDOR = :codigo) c` },
	{ nome: 'nota(s) fiscal(is)', sql: soma(`SELECT COUNT(*) FROM ${PRINCIPAL}.cad_nf WHERE CLI_FOR = 'F' AND CODIGO_CLI_FOR = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.cad_nf WHERE TRANSPORTADORA = :codigo AND NOT (CLI_FOR = 'F' AND CODIGO_CLI_FOR = :codigo)`, `SELECT COUNT(*) FROM ${PRINCIPAL}.nf_antiga WHERE CLI_FOR = 'F' AND COD_CLIFOR = :codigo`) },
	{ nome: 'pedido(s)/orçamento(s) de venda', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_orca WHERE TRANSPORTADORA = :codigo OR FORNECEDOR_PADRAO_ID = :codigo` },
	{ nome: 'produto(s) com código do fornecedor', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.for_prod WHERE FORNECEDOR = :codigo` },
	{ nome: 'serviço(s) com código do fornecedor', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.for_serv WHERE FORNECEDOR = :codigo` },
	{ nome: 'produto(s) com último fornecedor ou compra automática', sql: 'SELECT COUNT(*) qtd FROM cad_prod WHERE ULT_FORNECEDOR = :codigo OR FORNECEDOR_COMPRA_AUTOMATICA_ID = :codigo' },
	{ nome: 'grade(s) com último fornecedor', sql: 'SELECT COUNT(*) qtd FROM grades WHERE ULT_FORNECEDOR = :codigo' },
	{ nome: 'autoria(s) de produto', sql: 'SELECT COUNT(*) qtd FROM autores_edicao_produto WHERE AUTOR_ID = :codigo' },
	{ nome: 'solicitação(ões) de alteração de custo', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.solicitacao_altera_ultimo_custo WHERE FORNECEDOR_ID = :codigo` },
	{ nome: 'lote(s)/série(s)', sql: soma('SELECT COUNT(*) FROM lotes_series WHERE FORNECEDOR = :codigo', `SELECT COUNT(*) FROM ${PRINCIPAL}.lotes_series_balanco WHERE FORNECEDOR = :codigo`) },
	{ nome: 'saldo(s) de terceiros', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.mvto_saldos WHERE CLI_FOR = 'F' AND COD_CLI_FOR = :codigo` },
	{ nome: 'transação(ões) (fornecedor de origem)', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.transacoes WHERE FORNEC_ORIGEM = :codigo` },
	{ nome: 'regra(s) fiscal(is)', sql: soma('SELECT COUNT(*) FROM regras_cfop WHERE FORNECEDOR = :codigo', 'SELECT COUNT(*) FROM regras_cofins WHERE FORNECEDOR = :codigo', 'SELECT COUNT(*) FROM regras_contribprev WHERE FORNECEDOR = :codigo') },
	{ nome: 'regra(s) de desconto, comissão ou liberação', sql: soma('SELECT COUNT(*) FROM regras_desconto WHERE FORNECEDOR_ID = :codigo', `SELECT COUNT(*) FROM ${PRINCIPAL}.regras_comis WHERE FORNECEDOR = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.regras_liberacao WHERE FORNECEDOR = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.regra_comis_marketplace WHERE FORNECEDOR_ID = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.tipo_lancamento_comis_marketplace WHERE FORNECEDOR_ID = :codigo`) },
	{ nome: 'cliente(s)', sql: soma('SELECT COUNT(*) FROM cad_clie WHERE TRANSPORTADORA = :codigo OR FORNECEDOR_COPIA_ID = :codigo OR FORNECEDOR_PADRAO_ID = :codigo', 'SELECT COUNT(*) FROM cad_clie_prospect WHERE TRANSPORTADORA = :codigo') },
	{ nome: 'colaborador(es)', sql: soma('SELECT COUNT(*) FROM cad_vend WHERE COMISSAO_FORNECEDOR_ID = :codigo OR FORNECEDOR_COPIA_ID = :codigo', 'SELECT COUNT(*) FROM vendedor_fornecedor_dropship WHERE FORNECEDOR_ID = :codigo') },
	{ nome: 'fornecedor(es) que o usam como transportadora', sql: 'SELECT COUNT(*) qtd FROM cad_forn WHERE (TRANSPORTADORA = :codigo OR TRANSPORTADORA_MKX_ID = :codigo) AND CODIGO <> :codigo' },
	{ nome: 'veículo(s)', sql: 'SELECT COUNT(*) qtd FROM cad_veic WHERE TRANSPORTADORA = :codigo' },
	{ nome: 'projeto(s)', sql: 'SELECT COUNT(*) qtd FROM projeto WHERE FORNECEDOR_ID = :codigo' },
	{ nome: 'item(ns) de ordem de serviço', sql: 'SELECT COUNT(*) qtd FROM ordem_servico_item WHERE FORNECEDOR_ID = :codigo' },
	{ nome: 'expedição(ões), carga(s), pesagem(ns) ou frete(s)', sql: soma(`SELECT COUNT(*) FROM ${PRINCIPAL}.expedicoes WHERE TRANSPORTADORA = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.mapa_carga WHERE TRANSPORTADORA = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.cad_pesagem WHERE FORNECEDOR_ID = :codigo OR TRANSPORTADORA_ID = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.cotacao_frete_pedido WHERE TRANSPORTADORA_ID = :codigo`, `SELECT COUNT(*) FROM ${PRINCIPAL}.faturamento_pedido_estoca WHERE TRANSPORTADORA_ID = :codigo`, 'SELECT COUNT(*) FROM webservice_pedido WHERE TRANSPORTADORA = :codigo') },
	{ nome: 'apontamento(s) de produção', sql: soma(`SELECT COUNT(*) FROM ${PRODUCAO}.apontamento_detalhe WHERE COD_FORNECEDOR = :codigo`, `SELECT COUNT(*) FROM ${PRODUCAO}.apontamento_entrada WHERE COD_FORNECEDOR = :codigo`) },
	{ nome: 'operação(ões) de produção', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.operacoes_fornecedor WHERE LIG_ID_FORNECEDOR = :codigo` },
	{ nome: 'bem(ns) do CIAP', sql: `SELECT COUNT(*) qtd FROM ${SPED}.prod_ciap WHERE ID_FORNECEDOR = :codigo` },
	{ nome: 'configuração(ões) de empresa ou integração', sql: soma(
		`SELECT COUNT(*) FROM ${PRINCIPAL}.empresas WHERE FORNECEDOR_JUROS_CARTAO_ARQUIVO = :codigo OR TRANSPORTADOR_MAGENTO_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.empresas_transportadoras_loggi WHERE TRANSPORTADORA_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.empresas_transportadoras_tex WHERE TRANSPORTADORA_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.empresas_transportadoras_vipp WHERE TRANSPORTADORA_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.empresa_transportadora_correios WHERE TRANSPORTADORA_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.integracao_intelipost_transportadora WHERE TRANSPORTADORA_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.integracao_plug4market WHERE TRANSPORTADOR_PADRAO_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.integracao_sisecommerce WHERE TRANSPORTADOR_PADRAO_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.integracao_vtex WHERE TRANSPORTADOR_PADRAO_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.parametro_api_sax_fornecedor WHERE FORNECEDOR_ID = :codigo`,
		`SELECT COUNT(*) FROM ${PRINCIPAL}.conciliacao_financeiro_marketplace WHERE :codigo IN (FORNECEDOR_COMISSAO_ID, FORNECEDOR_TARIFAS_ID, FORNECEDOR_DESCONTO_ID, FORNECEDOR_RESSARCIMEN_ID, FORNECEDOR_RESS_COMISSAO_ID, FORNECEDOR_DEVOLUCAO_ID, FORNECEDOR_CANC_LOJA_ID, FORNECEDOR_FRETE_ID)`,
	) },
];

// Registro para o log com os contatos em texto (os contatos ficam em for_cont, fora do model)
async function comContatos(f) {
	if (!f) return f;
	const registro = { ...f, contatos: contatos.paraLog(await contatos.ler(f.codigo)) };
	if (await opcaoSimples.disponivel('cad_forn')) registro.opcao_simples_ibscbs = opcaoSimples.OPCOES[await opcaoSimples.ler('cad_forn', f.codigo)];
	registro.datafrete_id = (await datafreteCampo.ler(f.codigo)) || '';
	return registro;
}

/** Opção do Simples para IBS/CBS (fora do model: a coluna depende do script da reforma tributária). Tira do corpo. */
function opcaoSimplesDoCorpo(req) {
	const corpo = req.body || {};
	const valor = corpo.opcao_simples_ibscbs;
	delete corpo.opcao_simples_ibscbs;
	return { valor, erro: opcaoSimples.validar(valor) };
}

/**
 * Contatos enviados pela tela: validados e conferida a permissão 002.06 quando mudam.
 * Devolve { lista } (null = não vieram) ou { resposta } com o 422/403 já enviado.
 */
async function contatosDoCorpo(req, res, codigo) {
	const problemas = [];
	const lista = contatos.validar((req.body || {}).contatos, problemas);
	delete (req.body || {}).contatos;
	if (problemas.length) return { resposta: res.status(422).json({ message: problemas.join('; '), erros: problemas }) };
	if (lista === null) return { lista };
	const atuais = codigo ? await contatos.ler(codigo) : [];
	if (contatos.iguais(atuais, lista)) return { lista: null };
	if (!await helper.verificarPermissao(PERMISSAO_CONTATOS, req.userId)) return { resposta: semPermissao(res, 'alterar os contatos de', 'Contatos (002.06)') };
	return { lista };
}

const descricaoLog = (f) => (f ? String(f.nome_fantasia || f.razao_social || '').trim() : '');

const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores';

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao} fornecedores.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

// Supervisor vê todos os tipos (retorna null = sem restrição)
async function tiposPermitidos(req) {
	if (req.supervisor === 'S') return null;

	const concedidas = await Permissoes.findAll({
		where: { colaborador: req.userId, operacoes: { [Op.in]: Object.keys(PERMISSOES_TIPO) } }
	});
	return concedidas.reduce((tipos, p) => tipos.concat(PERMISSOES_TIPO[p.operacoes] || []), []);
}

/** GET /fornecedor/filtros — catálogo do filtro avançado da listagem. */
const seloAvaliacao = require('../../services/compras/avaliacao_fornecedor/selo');
/** Classe da avaliação de fornecedores para a listagem, a prévia e o cadastro. */
const resumoSelo = (s) => ({
	classe: (s && s.classe) || '', rotulo: (s && s.rotulo) || 'Sem avaliação', iqf: s ? s.iqf : null, periodo: s ? s.periodo : null,
	eliminatorio: (s && s.eliminatorio) || '', homologacao: (s && s.homologacao) || '', homologacao_rotulo: (s && s.homologacao_rotulo) || 'Sem homologação',
});
module.exports.resumoSelo = resumoSelo;

module.exports.filtros = (req, res) => filtrosFornecedor.catalogo(req, res);

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		params.tipos_permitidos = await tiposPermitidos(req)
		// Lista de fornecedores do colaborador (parâmetro FORNECEDOR_COLABORADOR)
		params.colaborador_sql = (await fornecedorColaborador.condicao(req, 'cad_forn.CODIGO')).replace(/^ AND /, '')

		// Filtro avançado (JSON), contagem para o painel (somente_total=1) e colunas escolhidas na grid (colunas=a,b)
		if (req.query.avancado) {
			try {
				const compilado = compilar(req.query.avancado, filtrosFornecedor.campos(), { permitido: await filtrosFornecedor.permitido(req) });
				if (compilado.sql) params.avancado_sql = sqlComValores(compilado, (v) => publico.escape(v));
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		params.somente_total = req.query.somente_total === '1';
		if (req.query.colunas) {
			const catalogo = filtrosFornecedor.colunas();
			params.colunas_extra = colunasGrid.colunasValidas(catalogo, req.query.colunas, await filtrosFornecedor.permitido(req))
				.filter((c) => catalogo[c].sql).map((c) => [catalogo[c].sql, `col_${c}`]);
		}

		const fornecedores = await FornecedorService.list(params)
		if (params.somente_total) return res.json({ total: fornecedores.count })
		// Avaliação de fornecedores ligada: classe e IQF de cada um (sem o parâmetro, o campo não vem)
		const selos = await seloAvaliacao.selosSeAtiva(fornecedores.data.map((f) => f.codigo)).catch(() => null)
		if (selos) fornecedores.data.forEach((f) => { const av = resumoSelo(selos.get(Number(f.codigo))); if (typeof f.setDataValue === 'function') f.setDataValue('avaliacao', av); else f.avaliacao = av })
		for(let i = 0; i < fornecedores.data.length; i++){
			fornecedores.data[i].codigo = helper.verificarCodificarPk(fornecedores.data[i].codigo)
		}
		res.json({ "total": fornecedores.count, "data": fornecedores.data })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

/**
 * Códigos dos fornecedores que a grid mostraria com estes filtros (texto, ativo, ativ_empr, estado, avancado),
 * com as mesmas restrições da listagem (tipos 002.12 a 002.18 e lista do colaborador). Usado pelas ações em lote,
 * como a cópia para clientes. Filtro avançado inválido lança ErroFiltro.
 */
module.exports.codigosFiltrados = async function(req, filtros = {}) {
	const params = { limit: 1000000, offset: 0, token_api: req.token_api, tipos_permitidos: await tiposPermitidos(req) }
	for (const campo of ['texto', 'ativo', 'ativ_empr', 'estado', 'fis_jur']) if (filtros[campo] !== undefined && filtros[campo] !== null) params[campo] = String(filtros[campo])
	params.colaborador_sql = (await fornecedorColaborador.condicao(req, 'cad_forn.CODIGO')).replace(/^ AND /, '')
	if (filtros.avancado) {
		const compilado = compilar(filtros.avancado, filtrosFornecedor.campos(), { permitido: await filtrosFornecedor.permitido(req) })
		if (compilado.sql) params.avancado_sql = sqlComValores(compilado, (v) => publico.escape(v))
	}
	const { data } = await FornecedorService.list(params)
	return data.map((f) => Number(f.codigo))
}

/** GET /fornecedor/parametros: opções do formulário que dependem do script aplicado na base da empresa. */
module.exports.parametros = async function(req, res) {
	try {
		res.json({
			tem_opcao_simples_ibscbs: await opcaoSimples.disponivel('cad_forn'), opcoes_simples_ibscbs: opcaoSimples.OPCOES,
			tem_datafrete: await datafreteCampo.integracaoAtiva(req).catch(() => false),
			// Módulo Shopping liberado: a tela mostra "Agrupar/desagrupar na chamada de capital" e o campo na prévia
			chamada_capital: await modulos.ativo('shopping').catch(() => false),
		})
	} catch (erro) {
		console.log(erro)
		res.status(500).json({ message: 'Não foi possível carregar as opções do cadastro de fornecedores.' })
	}
}

/**
 * PUT /fornecedor/:id/chamada-capital { agrupar: 'S' | 'N' } — "Agrupar/desagrupar proprietário na chamada de capital"
 * do desktop (u_consultafornecedor.pas, ppAgruparFaturChamadaCapClick): com S, os imóveis do proprietário saem num
 * só faturamento na chamada de capital do Shopping. Só com o módulo Shopping liberado; exige Alterar (002.03), como
 * qualquer alteração do cadastro (o desktop não conferia permissão), e grava a auditoria.
 */
module.exports.chamadaCapital = async function(req, res) {
	if (!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (002.03)')
	try {
		if (!await modulos.ativo('shopping').catch(() => false)) {
			return res.status(422).json({ message: 'O agrupamento na chamada de capital só vale com o módulo Shopping liberado para a empresa.' })
		}
		const agrupar = String((req.body || {}).agrupar || '').toUpperCase()
		if (!['S', 'N'].includes(agrupar)) return res.status(422).json({ message: 'Informe agrupar = S ou N.', erros: ['Informe agrupar = S ou N.'] })
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0
		const [f] = await publico.query('SELECT CODIGO codigo, TRIM(RAZAO_SOCIAL) razao_social, AGRUP_CHAMADACAP agrup_chamadacap FROM cad_forn WHERE CODIGO = :codigo',
			{ replacements: { codigo }, type: QueryTypes.SELECT })
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' })
		if (f.agrup_chamadacap !== agrupar) {
			await publico.query('UPDATE cad_forn SET AGRUP_CHAMADACAP = :agrupar WHERE CODIGO = :codigo', { replacements: { agrupar, codigo } })
			await auditoria.registrar(req, {
				...LOG, registroId: codigo, acao: 'A', antes: { agrup_chamadacap: f.agrup_chamadacap }, depois: { agrup_chamadacap: agrupar },
				descricao: `${f.razao_social}: ${agrupar === 'S' ? 'agrupou' : 'desagrupou'} os imóveis na chamada de capital`,
			})
		}
		res.json({
			codigo: helper.verificarCodificarPk(codigo), agrup_chamadacap: agrupar,
			message: agrupar === 'S' ? 'Os imóveis deste proprietário serão agrupados no faturamento da chamada de capital.' : 'Os imóveis deste proprietário serão faturados separadamente na chamada de capital.',
		})
	} catch (erro) {
		console.error('Chamada de capital do fornecedor:', erro)
		res.status(500).json({ message: 'Não foi possível alterar o agrupamento na chamada de capital agora.' })
	}
}

module.exports.read = async function(req, res) {
	try{
		const fornecedor = await FornecedorService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		const tipos = await tiposPermitidos(req)
		if(fornecedor && tipos && !tipos.includes(fornecedor.ativ_empr)) return res.json(null)
		if(fornecedor && !(await fornecedorColaborador.liberado(req, fornecedor.codigo))) return res.status(403).json({ message: fornecedorColaborador.MENSAGEM })
		if(fornecedor) {
			const selos = await seloAvaliacao.selosSeAtiva([fornecedor.codigo]).catch(() => null)
			if (selos) fornecedor.avaliacao = resumoSelo(selos.get(Number(fornecedor.codigo)))
			fornecedor.contatos = await contatos.ler(fornecedor.codigo)
			fornecedor.tem_opcao_simples_ibscbs = await opcaoSimples.disponivel('cad_forn')
			fornecedor.opcao_simples_ibscbs = await opcaoSimples.ler('cad_forn', fornecedor.codigo)
			fornecedor.tem_datafrete = await datafreteCampo.integracaoAtiva(req).catch(() => false)
			fornecedor.datafrete_id = await datafreteCampo.ler(fornecedor.codigo)
			fornecedor.codigo = helper.verificarCodificarPk(fornecedor.codigo)
		}
		res.json(fornecedor)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

/**
 * CPF/CNPJ já usado por outro fornecedor: com o parâmetro da empresa "Permitir CPF/CNPJ repetido" = Não (como no
 * desktop), a gravação é recusada e a mensagem mostra o fornecedor que já tem o documento.
 */
async function documentoRepetido(cnpj, codigo) {
	const digitos = documentos.limpar(cnpj); // letras e dígitos: CNPJ alfanumérico
	if (!digitos || /^0+$/.test(digitos)) return null;
	const empresa = await parametrosCliente.empresaDoLogin();
	if (empresa && String(empresa.CPF_REPETIDO || '').toUpperCase() === 'S') return null;
	const [outro] = await publico.query(`SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM cad_forn
		WHERE UPPER(REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '')) = :digitos AND CODIGO <> :codigo LIMIT 1`,
	{ replacements: { digitos, codigo: Number(codigo) || 0 }, type: QueryTypes.SELECT });
	return outro ? `Este CPF/CNPJ já está cadastrado no fornecedor ${outro.codigo} - ${outro.nome}. O parâmetro da empresa "Permitir CPF/CNPJ repetido" está desligado (Empresas > Parâmetros da empresa > Regras das telas).` : null;
}

module.exports.create = async function(req, res) {
	if(!await helper.verificarPermissao(PERMISSAO_NOVO, req.userId)) return semPermissao(res, 'cadastrar', 'Novo (002.02)')
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const repetido = await documentoRepetido(req.body.cnpj, 0)
		if (repetido) return res.status(422).json({ message: repetido, erros: [repetido] })
		const simples = opcaoSimplesDoCorpo(req)
		if (simples.erro) return res.status(422).json({ message: simples.erro, erros: [simples.erro] })
		const df = datafreteCampo.doCorpo(req.body)
		const dfErro = df.problema || (df.veio ? await datafreteCampo.repetido(df.valor, 0) : null)
		if (dfErro) return res.status(422).json({ message: dfErro, erros: [dfErro] })
		const ct = await contatosDoCorpo(req, res, 0)
		if (ct.resposta) return ct.resposta
		const fornecedor = await FornecedorService.create(req.body);
		if (fornecedor && ct.lista) await contatos.gravar(fornecedor.codigo, ct.lista)
		if (fornecedor) await opcaoSimples.gravar('cad_forn', fornecedor.codigo, simples.valor)
		if (fornecedor && df.veio) await datafreteCampo.gravar(fornecedor.codigo, df.valor)
		await auditoria.registrar(req, { ...LOG, registroId: fornecedor && fornecedor.codigo, acao: 'I', depois: await comContatos(fornecedor), descricao: descricaoLog(fornecedor) })
		await require('../../services/integracao/mercos/enfileirar').aoGravar('FORNECEDOR', Number(helper.verificarDecodificarPk(fornecedor && fornecedor.codigo)))
		res.json(fornecedor);
	}catch(erro){
		if(erro instanceof FornecedorService.VinculoInvalido) return res.status(422).json({ message: erro.message })
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	if(!await helper.verificarPermissao(PERMISSAO_ALTERAR, req.userId)) return semPermissao(res, 'alterar', 'Alterar (002.03)')
	try{
		const pReq = req.body || {};
		// O código vem da URL (PUT /fornecedor/:id); o do corpo é opcional e não pode apontar para outro registro
		pReq.codigo = helper.verificarDecodificarPk(req.params.id || pReq.codigo)
		if(!pReq.codigo) return res.status(400).json({ message: 'Código do fornecedor não informado.' })

		const simples = opcaoSimplesDoCorpo(req)
		if (simples.erro) return res.status(422).json({ message: simples.erro, erros: [simples.erro] })
		const df = datafreteCampo.doCorpo(pReq)
		const dfErro = df.problema || (df.veio ? await datafreteCampo.repetido(df.valor, pReq.codigo) : null)
		if (dfErro) return res.status(422).json({ message: dfErro, erros: [dfErro] })
		const antes = await comContatos(await FornecedorService.details({ codigo: pReq.codigo }))
		if (!antes) return res.status(404).json({ message: 'Fornecedor não encontrado.' })
		const ct = await contatosDoCorpo(req, res, pReq.codigo)
		if (ct.resposta) return ct.resposta
		if (pReq.cnpj !== undefined && antes && documentos.limpar(pReq.cnpj) !== documentos.limpar(antes.cnpj)) {
			const repetido = await documentoRepetido(pReq.cnpj, pReq.codigo)
			if (repetido) return res.status(422).json({ message: repetido, erros: [repetido] })
		}
		let fornecedor = await FornecedorService.update(pReq)
		if(!fornecedor) return res.status(404).json({ message: 'Fornecedor não encontrado.' })
		if (ct.lista) await contatos.gravar(pReq.codigo, ct.lista)
		await opcaoSimples.gravar('cad_forn', pReq.codigo, simples.valor)
		if (df.veio) await datafreteCampo.gravar(pReq.codigo, df.valor)

		const depois = await comContatos(await FornecedorService.details({ codigo: pReq.codigo }))
		await auditoria.registrar(req, { ...LOG, registroId: pReq.codigo, acao: 'A', antes, depois, descricao: descricaoLog(depois) })
		await require('../../services/integracao/mercos/enfileirar').aoGravar('FORNECEDOR', Number(helper.verificarDecodificarPk(pReq.codigo)))
		
		fornecedor.codigo = helper.verificarCodificarPk(fornecedor.codigo)
		
		res.json(fornecedor);
	}catch(erro){
		if(erro instanceof FornecedorService.VinculoInvalido) return res.status(422).json({ message: erro.message })
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

module.exports.delete = async function(req, res) {
	if(!await helper.verificarPermissao(PERMISSAO_EXCLUIR, req.userId)) return semPermissao(res, 'excluir', 'Excluir (002.04)')
	const codigos = String(req.params.id).split(',').map((valor) => Number(helper.verificarDecodificarPk(valor)) || 0).filter(Boolean);

	try{
		const fornecedores = []
		for (const codigo of [...new Set(codigos)]) {
			const fornecedor = await comContatos(await FornecedorService.details({ codigo }))
			if (fornecedor) fornecedores.push(fornecedor)
		}
		if (!fornecedores.length) return res.status(404).json({ message: `Fornecedor(es) ${req.params.id} não encontrado(s).` })

		// Fornecedor com movimento ou vínculo não é excluído: o caminho é inativar. Se algum dos selecionados
		// estiver em uso, nenhum é excluído e a resposta lista os que impedem a exclusão.
		const bloqueados = []
		for (const fornecedor of fornecedores) {
			const usos = await emUso(USOS(), { codigo: Number(fornecedor.codigo) })
			if (usos.length) bloqueados.push(`${fornecedor.codigo} - ${descricaoLog(fornecedor)}: ${usos.join(', ')}`)
		}
		if (bloqueados.length) {
			const nenhum = fornecedores.length > 1 ? ' Nenhum dos selecionados foi excluído.' : ''
			return res.status(409).json({ message: `Fornecedor em uso não pode ser excluído; inative o cadastro.${nenhum} ${bloqueados.join('; ')}`, bloqueados })
		}

		const codigosMercos = await require('../../services/integracao/mercos/enfileirar').codigosNaMercos('FORNECEDOR', fornecedores.map((f) => Number(f.codigo)))
		await FornecedorService.delete(fornecedores.map((f) => Number(f.codigo)))
		for (const antes of fornecedores) {
			await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'E', antes, descricao: descricaoLog(antes) })
		}
		await require('../../services/integracao/mercos/enfileirar').aoExcluir('FORNECEDOR', codigosMercos)
		res.json({ message: `${fornecedores.length} fornecedor(es) removido(s).` })
	}catch(erro){
		// Chave estrangeira do banco (tabela do SAX desktop) ainda aponta para o fornecedor
		const tabela = referenciaBloqueada(erro)
		if (tabela) return res.status(409).json({ message: `O fornecedor não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` })
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}
