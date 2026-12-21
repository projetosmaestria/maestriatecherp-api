const Op = require('sequelize').Op;
const Sequelize = require('sequelize');
const { QueryTypes } = require('sequelize');
const ClienteService = require('../../services/geral/cliente');
const Cliente = require('../../models/geral/cliente');
const ClienteContato = require('../../models/geral/cliente_contato');
const ClienteSubregiao = require('../../models/geral/cliente_subregiao');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const { ehCredencial } = require('../../utils/credenciais');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosCliente = require('./cliente_filtros');
const cadastro = require('./cliente_cadastro');
const adicionais = require('./cliente_dados_adicionais');
const complemento = require('./cliente_complemento');
const parametrosCliente = require('../../utils/parametros_cliente');
const projuris = require('../../utils/projuris_campo');
const xkeychatVinculos = require('../../services/integracao/xkeychat_vinculos');
const filiais = require('../../utils/filiais_usuario');

// Cadastros > Colaboradores > Configurar Permissões > Cadastros > Clientes > 001 - Cadastro
const P = {
	novo: '001.02', alterar: '001.03', excluir: '001.04', contatos: '001.06', vendedor: '001.14', documento: '001.15',
	outrosVendedores: '001.18', detalhesOutros: '001.22', redeGrupo: '001.35', limiteCredito: '001.21',
	// Conferidas em cliente_dados_adicionais.conferir()
	dataRecadastro: '001.25', descontoFinanceiro: '001.37',
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro';

const DOC_CORINGA = ['999.999.999-99', '99999999999', '00000000000', '00000000000000'];
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];

const PRINCIPAL = bancoEmpresa.banco('principal');
const FINANCEIRO = bancoEmpresa.banco('financeiro');
// Onde o cliente é usado (sem chave estrangeira); conferido antes de excluir.
// Os vínculos do próprio cadastro não contam e saem junto com o cliente: contatos, sub-regiões,
// atividades, tabelas de preço, formas de pagamento e tipos de recebimento.
const USOS = () => [
	{ nome: 'notas fiscais', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_nf WHERE CLI_FOR = 'C' AND CODIGO_CLI_FOR = :codigo` },
	{ nome: 'orçamentos e pedidos', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_orca WHERE CLIENTE = :codigo` },
	{ nome: 'contas a receber', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.ct_receb WHERE CLIENTE = :codigo` },
	{ nome: 'créditos do cliente', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.cred_clie WHERE CLIENTE = :codigo` },
	{ nome: 'cheques', sql: `SELECT (SELECT COUNT(*) FROM ${FINANCEIRO}.cheques WHERE CLIENTE = :codigo) + (SELECT COUNT(*) FROM ${FINANCEIRO}.che_emit WHERE CLIENTE = :codigo) + (SELECT COUNT(*) FROM ${FINANCEIRO}.desc_cheques WHERE CLIENTE = :codigo) qtd` },
	{ nome: 'cartões', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.cartao_mvtos WHERE CLIENTE = :codigo` },
	{ nome: 'pagamentos', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO}.transacao_pgto WHERE CLIENTE_ID = :codigo` },
	{ nome: 'contratos', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.contratos WHERE CLIENTE = :codigo` },
	{ nome: 'pesagens', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.cad_pesagem WHERE CLIENTE_ID = :codigo` },
	{ nome: 'PDV', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.venda_aberta WHERE CLIENTE_ID = :codigo` },
	{ nome: 'conta corrente', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.lancamento_conta_corrente WHERE CLIENTE_ID = :codigo` },
	{ nome: 'promessas', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.promessa_cliente WHERE CLIENTE_ID = :codigo` },
	{ nome: 'sucata', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.lancamento_sucata WHERE CLIENTE_ID = :codigo` },
	{ nome: 'liberações de venda', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.liberar_venda WHERE CLIENTE = :codigo` },
	{ nome: 'observações', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.obs_cli WHERE CLIENTE = :codigo` },
	{ nome: 'dispositivos', sql: `SELECT COUNT(*) qtd FROM ${PRINCIPAL}.device WHERE CLIENTE_ID = :codigo` },
	{ nome: 'veículos', sql: 'SELECT COUNT(*) qtd FROM cad_veic WHERE CLIENTE = :codigo' },
	{ nome: 'produtos que o cliente possui', sql: 'SELECT COUNT(*) qtd FROM prod_clie WHERE CLIENTE = :codigo' },
	{ nome: 'colaboradores vinculados', sql: 'SELECT COUNT(*) qtd FROM cad_vend WHERE CLIENTE_ID = :codigo' },
	{ nome: 'descontos de produtos', sql: 'SELECT COUNT(*) qtd FROM desc_prod WHERE CLIENTE = :codigo' },
	{ nome: 'integração Mercos', sql: 'SELECT (SELECT COUNT(*) FROM cliente_mercos_filial WHERE CLIENTE_ID = :codigo) + (SELECT COUNT(*) FROM cliente_mercos_ids WHERE CLIENTE_ID = :codigo) qtd' },
];

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'cad_clie',
	entidade: 'Cliente',
	rotulos: {
		tipo: 'Tipo de pessoa', doc: 'CPF/CNPJ', nome: 'Razão social / nome', apelido: 'Nome fantasia / apelido', rg: 'IE / RG', ativo: 'Situação',
		telefone: 'Telefone comercial', telefone_res: 'Telefone residencial', celular: 'Celular', email: 'E-mail', email_fiscal: 'E-mail fiscal (NF-e)', site: 'Site',
		cep: 'CEP', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', codigo_ibge: 'Código IBGE', pais: 'País',
		vendedor_id: 'Vendedor', rede_grupo_id: 'Rede/grupo', subregioes: 'Sub-regiões', contatos: 'Contatos',
		...cadastro.ROTULOS,
		...complemento.ROTULOS,
		projuris_id: projuris.ROTULO,
		nao_receber_whatsapp: xkeychatVinculos.ROTULO_OPT_OUT,
	},
};
// Código da pessoa no ProJuris (a sincronização grava; a tela corrige): fora do model, ver utils/projuris_campo.js
const TABELA_CLIENTE = () => `${bancoEmpresa.banco('publico')}.cad_clie`;
const lerProjuris = (codigo) => projuris.ler(publico, TABELA_CLIENTE(), 'CODIGO', Number(helper.verificarDecodificarPk(codigo)) || 0);
const CAMPOS_LOG = Object.keys(LOG.rotulos).filter((c) => !['subregioes', 'contatos'].includes(c) && !cadastro.ROTULOS[c]);
const CAMPOS_TEXTO = { nome: 100, apelido: 100, rg: 20, telefone: 15, telefone_res: 15, celular: 15, site: 50, cep: 9, endereco: 100, numero: 10, complemento: 100, bairro: 50, cidade: 50, codigo_ibge: 7, pais: 50 };

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${funcao}</small>`
	});
}

const pode = (codigo, req) => req.supervisor === 'S' || helper.verificarPermissao(codigo, req.userId);
const soDigitos = (v) => String(v || '').replace(/\D/g, '');

function cpfValido(cpf) {
	if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
	for (const t of [9, 10]) {
		let soma = 0;
		for (let i = 0; i < t; i++) soma += Number(cpf[i]) * (t + 1 - i);
		if ((soma * 10) % 11 % 10 !== Number(cpf[t])) return false;
	}
	return true;
}

function cnpjValido(cnpj) {
	if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
	const calc = (base) => {
		const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const resto = base.split('').reduce((s, d, i) => s + Number(d) * pesos[i], 0) % 11;
		return resto < 2 ? 0 : 11 - resto;
	};
	return calc(cnpj.slice(0, 12)) === Number(cnpj[12]) && calc(cnpj.slice(0, 13)) === Number(cnpj[13]);
}

// CPF e CNPJ ficam gravados com máscara, como no desktop
function formatarDoc(d) {
	return d.length === 11
		? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4')
		: d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

const docSemMascara = Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.col('CPF'), '.', ''), '/', ''), '-', '');

// Acesso a clientes de outros vendedores (mesma regra da listagem do service)
async function acessoTotal(req, permissao) {
	const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V';
	return !vendedor || req.supervisor === 'S' || await helper.verificarPermissao(permissao, req.userId);
}

async function nomes(cliente) {
	const c = typeof cliente.get === 'function' ? cliente.get({ plain: true }) : cliente;
	const codigo = Number(helper.verificarDecodificarPk(c.codigo));
	const [vend] = c.vendedor_id ? await publico.query('SELECT NOME nome, APELIDO apelido FROM cad_vend WHERE CODIGO = :c', { replacements: { c: Number(helper.verificarDecodificarPk(c.vendedor_id)) }, type: QueryTypes.SELECT }) : [];
	const [rede] = c.rede_grupo_id ? await publico.query('SELECT NOME nome FROM redes_grupos WHERE CODIGO = :c', { replacements: { c: c.rede_grupo_id }, type: QueryTypes.SELECT }) : [];
	const subregioes = await publico.query('SELECT s.CODIGO codigo, s.NOME nome FROM clientes_subregiao cs JOIN subregioes s ON s.CODIGO = cs.SUBREGIAO WHERE cs.CLIENTE = :c ORDER BY s.NOME', { replacements: { c: codigo }, type: QueryTypes.SELECT });
	const contatos = await ClienteContato.findAll({ where: { cliente_id: codigo }, raw: true });
	return { vend, rede, subregioes, contatos };
}

// Registro no formato do log: vínculos pelo nome e listas como texto
async function paraLog(cliente) {
	if (!cliente) return null;
	const c = typeof cliente.get === 'function' ? cliente.get({ plain: true }) : cliente;
	const n = await nomes(c);
	const dados = {};
	CAMPOS_LOG.forEach((campo) => { dados[campo] = c[campo]; });
	dados.tipo = { F: 'Pessoa física', J: 'Pessoa jurídica' }[c.tipo] || c.tipo;
	dados.ativo = c.ativo === 'N' ? 'Inativo' : 'Ativo';
	dados.vendedor_id = n.vend ? `${n.vend.apelido || n.vend.nome} (${helper.verificarDecodificarPk(c.vendedor_id)})` : '';
	dados.rede_grupo_id = n.rede ? `${n.rede.nome} (${c.rede_grupo_id})` : '';
	dados.subregioes = n.subregioes.map((s) => s.nome).join(', ');
	dados.contatos = n.contatos.map((ct) => [ct.nome, ct.setor, ct.telefone || ct.celular, ct.ramal ? `ramal ${ct.ramal}` : '', ct.fax ? `fax ${ct.fax}` : '', ct.email, String(ct.data_nasc || '').slice(0, 10) > '1900-01-01' ? `nasc. ${String(ct.data_nasc).slice(0, 10).split('-').reverse().join('/')}` : '', ct.comprador === 'S' ? 'comprador' : '', ct.receber_catalogo === 'S' ? 'recebe catálogo' : '', ct.ativo === 'N' ? 'inativo' : ''].filter(Boolean).join(' · ')).sort().join('; ');
	// Dados adicionais (fora do model) lidos do banco: condições comerciais, dados pessoais, referências...
	Object.assign(dados, cadastro.paraLog({ ...c, ...await adicionais.ler(c.codigo) }, await cadastro.listasDoCliente(Number(helper.verificarDecodificarPk(c.codigo)))));
	// Vínculos (transportadora, padrões, representante, CRM) com o nome, não só o código
	await adicionais.nomesNoLog(dados);
	Object.assign(dados, complemento.paraLog(await complemento.ler(Number(helper.verificarDecodificarPk(c.codigo)))));
	dados.projuris_id = await lerProjuris(c.codigo);
	dados.nao_receber_whatsapp = (await xkeychatVinculos.lerCliente(helper.verificarDecodificarPk(c.codigo))) === 'S' ? 'Sim' : 'Não';
	return dados;
}

// Valida o corpo; "atual" é o cliente gravado (alteração). Devolve os dados e os problemas
async function montarDados(body, atual, regras) {
	const criando = !atual;
	const dados = { ...body };
	const problemas = [];
	delete dados.codigo;
	// Fornecedor de origem só na inclusão ("Novo cliente a partir do fornecedor")
	if (criando && Number(body.fornecedor_copia_id) > 0) dados.fornecedor_copia_id = Number(helper.verificarDecodificarPk(body.fornecedor_copia_id)) || null;
	else delete dados.fornecedor_copia_id;

	if (criando || body.tipo !== undefined) {
		dados.tipo = body.tipo === 'F' ? 'F' : body.tipo === 'J' ? 'J' : (criando ? 'J' : atual.tipo);
	}
	const tipo = dados.tipo || atual.tipo;

	if (criando || body.nome !== undefined) {
		dados.nome = String(body.nome || '').trim();
		if (!dados.nome) problemas.push(tipo === 'J' ? 'Informe a razão social' : 'Informe o nome');
	}
	for (const [campo, max] of Object.entries(CAMPOS_TEXTO)) {
		if (dados[campo] !== undefined && dados[campo] !== null && String(dados[campo]).length > max) problemas.push(`${LOG.rotulos[campo] || campo} deve ter até ${max} caracteres`);
	}
	if (body.estado !== undefined && body.estado !== '' && !UFS.includes(String(body.estado).toUpperCase())) problemas.push('UF inválida');
	if (dados.estado) dados.estado = String(dados.estado).toUpperCase();
	if (body.email !== undefined && body.email && !/^\S+@\S+\.\S+/.test(String(body.email).split(/[;,]/)[0].trim())) problemas.push('E-mail inválido');

	// Documento: preenchido precisa ser válido para o tipo e não pode repetir
	if (body.doc !== undefined && body.doc !== null && String(body.doc).trim() !== '') {
		const doc = soDigitos(body.doc);
		if (DOC_CORINGA.includes(String(body.doc).trim()) || DOC_CORINGA.includes(doc)) {
			if (criando) problemas.push('Informe um CPF/CNPJ válido');
			else delete dados.doc;
		} else if (tipo === 'F' ? !cpfValido(doc) : !cnpjValido(doc)) {
			problemas.push(tipo === 'F' ? 'CPF inválido' : 'CNPJ inválido');
		} else {
			dados.doc = formatarDoc(doc);
			const where = [Sequelize.where(docSemMascara, doc)];
			if (atual) where.push({ codigo: { [Op.ne]: Number(helper.verificarDecodificarPk(atual.codigo)) } });
			const repetido = await Cliente.findOne({ where: { [Op.and]: where }, attributes: ['codigo', 'nome'], raw: true });
			// Parâmetro da empresa "Permitir CPF/CNPJ repetido" (o formulário já avisa qual cliente tem o documento)
			if (repetido && !regras.permitir_doc_repetido) problemas.push(`Já existe o cliente ${repetido.codigo} (${repetido.nome}) com este CPF/CNPJ`);
		}
	} else if (criando) {
		problemas.push(tipo === 'F' ? 'Informe o CPF' : 'Informe o CNPJ');
	} else {
		delete dados.doc;
	}

	// Vínculos (0 = sem vínculo, como no desktop)
	if (body.vendedor_id !== undefined) {
		dados.vendedor_id = Number(helper.verificarDecodificarPk(body.vendedor_id)) || 0;
		if (dados.vendedor_id && !(await publico.query('SELECT COUNT(*) qtd FROM cad_vend WHERE CODIGO = :c', { replacements: { c: dados.vendedor_id }, type: QueryTypes.SELECT }))[0].qtd) problemas.push('Vendedor não encontrado');
	}
	if (body.rede_grupo_id !== undefined) {
		dados.rede_grupo_id = Number(helper.verificarDecodificarPk(body.rede_grupo_id)) || 0;
		if (dados.rede_grupo_id && !(await publico.query('SELECT COUNT(*) qtd FROM redes_grupos WHERE CODIGO = :c', { replacements: { c: dados.rede_grupo_id }, type: QueryTypes.SELECT }))[0].qtd) problemas.push('Rede/grupo não encontrado');
	}
	if (Array.isArray(body.subregioes)) {
		const ids = body.subregioes.map((s) => Number(typeof s === 'object' ? s.subregiao_id : s)).filter(Boolean);
		if (ids.length) {
			const existentes = await publico.query('SELECT CODIGO codigo FROM subregioes WHERE CODIGO IN (:ids)', { replacements: { ids }, type: QueryTypes.SELECT });
			if (existentes.length !== new Set(ids).size) problemas.push('Sub-região não encontrada');
		}
		dados.subregioes = [...new Set(ids)].map((subregiao_id) => ({ subregiao_id }));
	}
	if (Array.isArray(body.contatos)) {
		body.contatos.forEach((ct, i) => {
			if (!String(ct.nome || '').trim()) problemas.push(`Informe o nome do contato ${i + 1}`);
			const nasc = String(ct.data_nasc || '').slice(0, 10);
			if (nasc && !/^\d{4}-\d{2}-\d{2}$/.test(nasc)) problemas.push(`Data de nascimento do contato ${i + 1} inválida`);
			ct.data_nasc = nasc || '1899-12-30';
			['comprador', 'receber_catalogo'].forEach((c) => { ct[c] = String(ct[c] || '').toUpperCase() === 'S' ? 'S' : 'N'; });
			ct.ativo = String(ct.ativo || 'S').toUpperCase() === 'N' ? 'N' : 'S';
		});
	}

	// Cadastro completo: fiscal, endereços de entrega e cobrança, crédito e listas vinculadas
	await cadastro.validarCampos(body, dados, problemas);
	const listas = await cadastro.validarListas(body, dados, problemas);

	// Obrigatórios pelos parâmetros, como o desktop: no cadastro novo e quando o formulário inteiro é gravado
	// (alterações parciais, como o vínculo com a empresa, não exigem completar o cadastro antigo)
	if (!atual || body.nome !== undefined) {
		const final = { ...(atual || {}), ...dados, tipo };
		const tabelas = listas.tabelas || (atual ? await publico.query('SELECT COD_TABELA tabela FROM tabprecos_cliente WHERE CLIENTE = :c', { replacements: { c: Number(helper.verificarDecodificarPk(atual.codigo)) }, type: QueryTypes.SELECT }) : []);
		cadastro.conferirObrigatorios(regras, final, tabelas, problemas);
	}
	const pj = projuris.doCorpo(body, 'numero');
	if (pj.problema) problemas.push(pj.problema);
	return { dados, problemas, listas, projuris: pj };
}

// Permissões especiais: só quando o valor realmente muda
async function conferirPermissoesEspeciais(req, res, dados, atual) {
	const mudou = (campo, valorAtual) => dados[campo] !== undefined && String(dados[campo] ?? '') !== String(valorAtual ?? '');
	if (atual && dados.doc !== undefined && soDigitos(dados.doc) !== soDigitos(atual.doc) && !DOC_CORINGA.includes(String(atual.doc || '').trim()) && soDigitos(atual.doc)) {
		if (!await pode(P.documento, req)) return semPermissao(res, 'alterar o CPF/CNPJ de clientes', 'Alterar CPF/CNPJ (001.15)');
	}
	if (mudou('vendedor_id', atual ? Number(helper.verificarDecodificarPk(atual.vendedor_id)) || 0 : 0) && !await pode(P.vendedor, req)) {
		return semPermissao(res, 'alterar o vendedor de clientes', 'Alterar vendedor (001.14)');
	}
	if (atual && dados.limite_credito !== undefined && Number(dados.limite_credito) !== Number(atual.limite_credito || 0) && !await pode(P.limiteCredito, req)) {
		return semPermissao(res, 'alterar o limite de crédito de clientes', 'Alterar limite de crédito (001.21)');
	}
	if (mudou('rede_grupo_id', atual ? atual.rede_grupo_id || 0 : 0) && !await pode(P.redeGrupo, req)) {
		return semPermissao(res, 'alterar a rede/grupo de clientes', 'Alterar/Atualizar Redes/Grupos (001.35)');
	}
	if (Array.isArray(dados.contatos) && !await pode(P.contatos, req)) {
		const antes = atual ? await ClienteContato.count({ where: { cliente_id: Number(helper.verificarDecodificarPk(atual.codigo)) } }) : 0;
		if (dados.contatos.length || antes) return semPermissao(res, 'alterar os contatos de clientes', 'Contatos (001.06)');
	}
	// Data de recadastro (001.25), % de desconto adicional financeiro (001.37), último contato (482.08) e empresa padrão liberada ao usuário
	const regra = await adicionais.conferir(req, dados, atual);
	if (regra) return regra.status === 403 && !regra.message ? semPermissao(res, regra.acao, regra.funcao) : res.status(regra.status).json({ message: regra.message });
	return null;
}

/** GET /cliente/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCliente.catalogo(req, res);
const mercosFila = () => require('../../services/integracao/mercos/enfileirar')

module.exports.index = async function (req, res) {
	try{
		let params = req.query
		params.user = {
			id: req.userId,
			supervisor: req.supervisor,
			tipo: req.tipo,
			operacoes: req.operacoes,
		}
		// Filtro avançado (JSON), contagem para o painel (somente_total=1) e colunas escolhidas na grid (colunas=a,b)
		if (req.query.avancado) {
			try {
				const compilado = compilar(req.query.avancado, filtrosCliente.campos(await filtrosCliente.contexto(req)), { permitido: await filtrosCliente.permitido(req) })
				if (compilado.sql) params.avancado_sql = sqlComValores(compilado, (v) => publico.escape(v))
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] })
				throw erro
			}
		}
		params.somente_total = req.query.somente_total === '1'
		if (req.query.colunas) {
			const catalogo = filtrosCliente.colunas(await filtrosCliente.contexto(req))
			params.colunas_extra = colunasGrid.colunasValidas(catalogo, req.query.colunas, await filtrosCliente.permitido(req))
				.filter((c) => catalogo[c].sql).map((c) => [catalogo[c].sql, `col_${c}`])
		}
		const clientes = await ClienteService.list(params)
		if (params.somente_total) return res.json({ total: clientes.total })
		for(let i = 0; i < clientes.length; i++){
			clientes[i].codigo = helper.verificarCodificarPk(clientes[i].codigo)
			clientes[i].vendedor_id = helper.verificarCodificarPk(clientes[i].vendedor_id)
		}
		res.json({ "total": clientes.total, "data": clientes })
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

// Leitura. Com ?contexto=cadastro (tela de clientes) confere a carteira do vendedor (001.22);
// sem ele, segue livre para as buscas de outras telas
module.exports.read = async function (req, res) {
	try{
		const cliente = await ClienteService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		if (!cliente) return res.status(404).json({ message: 'Cliente não encontrado.' })
		if (req.query.contexto === 'cadastro' && String(cliente.vendedor_id || 0) !== String(req.userId) && !await acessoTotal(req, P.detalhesOutros)) {
			return semPermissao(res, 'consultar clientes de outros vendedores', 'Consultar detalhes de clientes de outros vendedores (001.22)')
		}
		cliente.codigo = helper.verificarCodificarPk(cliente.codigo)
		cliente.vendedor_id = helper.verificarCodificarPk(cliente.vendedor_id)
		if(cliente.vendedor != null)
			cliente.vendedor.codigo = helper.verificarCodificarPk(cliente.vendedor.codigo)
		cliente.subregioes_dados = (await nomes(cliente)).subregioes
		const codigoCliente = Number(helper.verificarDecodificarPk(cliente.codigo))
		cliente.listas = await cadastro.listasDoCliente(codigoCliente)
		Object.assign(cliente, await adicionais.lerTela(req, codigoCliente))
		// Listas do desktop (sócios, avalistas...) em `complemento_listas`: `complemento` é o complemento do endereço
		// (com o mesmo nome, a tela gravava "[object Object]" no endereço a cada alteração)
		cliente.complemento_listas = await complemento.ler(codigoCliente, req)
		cliente.projuris_id = await lerProjuris(codigoCliente)
		cliente.nao_receber_whatsapp = await xkeychatVinculos.lerCliente(codigoCliente)
		cliente.data_nasc = /^\d{4}-\d{2}-\d{2}/.test(String(cliente.data_nasc || '')) && String(cliente.data_nasc).slice(0, 10) > '1900-01-01' ? String(cliente.data_nasc).slice(0, 10) : ''
		// Cadastro antigo com o tipo de recebimento só no campo TIPO_REC: sugerido como padrão (gravado no campo novo ao salvar)
		if (!cliente.listas.tipos.length && !Number(cliente.tipo_recebimento_id)) {
			const [antigo] = await publico.query(`SELECT c.TIPO_REC codigo, (SELECT TRIM(r.NOME) FROM ${FINANCEIRO}.tip_rece r WHERE r.CODIGO = c.TIPO_REC LIMIT 1) descricao FROM cad_clie c WHERE c.CODIGO = :c AND c.TIPO_REC > 0`, { replacements: { c: codigoCliente }, type: QueryTypes.SELECT })
			if (antigo) cliente.tipo_recebimento_sugerido = antigo
		}
		res.json(cliente)
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

// Todas as colunas do cliente (coluna, valor e comentário do banco), para a seção somente leitura
// Resumo financeiro do painel de prévia: precisa de Consultar recebimentos (102.01); sem 102.14 só os títulos do próprio vendedor
const PERMISSAO_FINANCEIRO = { codigo: '102.01', caminho: 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)' }
// Última compra de clientes de outros vendedores (477.02), como no desktop
const PERMISSAO_ULTIMA_COMPRA = { codigo: '477.02', caminho: 'Gestão Vendas &gt; 477 - Clientes &gt; Marcar Visualizar Data da Última Compra, Outros Vendedores (477.02)' }
const PERMISSAO_ULTIMA_COMPRA_CONSULTAR = { codigo: '477.01', caminho: 'Gestão Vendas &gt; 477 - Clientes &gt; Marcar Consultar Data da Última Compra (477.01)' }
const avisoPermissao = (acao, p) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${p.caminho}</small>`

/**
 * GET /cliente/:id/resumo — dados do painel de prévia da listagem de clientes: identificação, contatos, comercial,
 * endereços (principal, cobrança e entrega), última compra e resumo financeiro (a receber, vencido e crédito).
 * Clientes de outros vendedores exigem 001.22; o financeiro exige 102.01 e a última compra 477.01 (de outros vendedores,
 * também a 477.02) — sem a permissão o bloco volta com `bloqueado` e a mensagem com o caminho.
 */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0
		const [c] = await publico.query(`
			SELECT c.CODIGO codigo, TRIM(c.NOME) nome, TRIM(c.APELIDO) apelido, c.FIS_JUR tipo, TRIM(c.CPF) doc, TRIM(c.RG) rg,
			       c.ATIVO ativo, IF(c.BLOQUEADO = 'S', 'S', 'N') bloqueado, TRIM(c.BLOQ_MOTIVO) bloqueio_motivo,
			       IF(c.CONSUMIDOR_FINAL = 'S', 'S', 'N') consumidor_final, c.ATIV_EMPR ativ_empr,
			       TRIM(c.TELEFONE_COM) telefone, TRIM(c.TELEFONE_RES) telefone_res, TRIM(c.CELULAR) celular,
			       TRIM(c.EMAIL) email, TRIM(c.EMAIL_FISCAL) email_fiscal, TRIM(c.SITE) site,
			       c.VENDEDOR vendedor_id, COALESCE(NULLIF(TRIM(v.APELIDO), ''), TRIM(v.NOME)) vendedor,
			       TRIM(r.NOME) rede_grupo, TRIM(tp.DESCRICAO) tabela_precos, TRIM(fp.DESCRICAO) forma_pagamento,
			       TRIM(c.ENDERECO) endereco, TRIM(c.NUMERO) numero, TRIM(c.COMPLEMENTO) complemento, TRIM(c.BAIRRO) bairro,
			       TRIM(c.CIDADE) cidade, TRIM(c.ESTADO) estado, TRIM(c.CEP) cep,
			       TRIM(c.ENDERECO_C) endereco_c, TRIM(c.NUMERO_C) numero_c, TRIM(c.COMPLEMENTO_C) complemento_c, TRIM(c.BAIRRO_C) bairro_c,
			       TRIM(c.CIDADE_C) cidade_c, TRIM(c.ESTADO_C) estado_c, TRIM(c.CEP_C) cep_c,
			       TRIM(c.ENDERECO_E) endereco_e, TRIM(c.NUMERO_E) numero_e, TRIM(c.COMPLEMENTO_E) complemento_e, TRIM(c.BAIRRO_E) bairro_e,
			       TRIM(c.CIDADE_E) cidade_e, TRIM(c.ESTADO_E) estado_e, TRIM(c.CEP_E) cep_e,
			       IF(c.ULTIMA_COMPRA > '1900-01-01', DATE_FORMAT(c.ULTIMA_COMPRA, '%Y-%m-%d'), NULL) ultima_compra, c.VALOR_ULT_COMPRA valor_ult_compra,
			       IF(c.PRIMEIRA_COMPRA > '1900-01-01', DATE_FORMAT(c.PRIMEIRA_COMPRA, '%Y-%m-%d'), NULL) primeira_compra,
			       c.CREDITO credito, c.CRED_LIBERADO credito_liberado,
			       IF(c.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro
			  FROM cad_clie c
			  LEFT JOIN cad_vend v ON v.CODIGO = c.VENDEDOR AND c.VENDEDOR > 0
			  LEFT JOIN redes_grupos r ON r.CODIGO = c.REDE_GRUPO AND c.REDE_GRUPO > 0
			  LEFT JOIN tab_precos tp ON tp.CODIGO = c.COD_TABELA AND c.COD_TABELA > 0
			  LEFT JOIN cad_fpgt fp ON fp.CODIGO = c.FORMA_PAGAMENTO_PADRAO_ID AND c.FORMA_PAGAMENTO_PADRAO_ID > 0
			 WHERE c.CODIGO = :codigo`, { replacements: { codigo }, type: QueryTypes.SELECT })
		if (!c) return res.status(404).json({ message: 'Cliente não encontrado.' })
		const outroVendedor = String(c.vendedor_id || 0) !== String(req.userId)
		if (outroVendedor && !await acessoTotal(req, P.detalhesOutros)) {
			return semPermissao(res, 'consultar clientes de outros vendedores', 'Consultar detalhes de clientes de outros vendedores (001.22)')
		}

		const [contato] = await publico.query(`SELECT TRIM(NOME) nome, TRIM(TELEFONE) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email, TRIM(SETOR) setor
			FROM cli_cont WHERE CLIENTE = :codigo AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY SEQUENCIA, CODIGO LIMIT 1`, { replacements: { codigo }, type: QueryTypes.SELECT })

		// Última compra (cadastro): 477.01 para ver a data; de cliente de outro vendedor, 477.02 (utils/compras_cliente.js)
		const ctxCompras = await require('../../utils/compras_cliente').contexto(req)
		const verUltimaCompra = require('../../utils/compras_cliente').veDataDo(ctxCompras, c.vendedor_id)
		const avisoUltimaCompra = ctxCompras.verData
			? avisoPermissao('ver a última compra de clientes de outros vendedores', PERMISSAO_ULTIMA_COMPRA)
			: avisoPermissao('consultar a data da última compra', PERMISSAO_ULTIMA_COMPRA_CONSULTAR)
		// Movimento só das empresas (filiais) liberadas ao usuário (utils/filiais_usuario.js); supervisor e acesso restrito
		// veem todas e ficam com as datas do cadastro. Com a visão limitada, a primeira e a última compra saem das notas
		// dessas empresas pela regra única de utils/compras_cliente.js (a mesma do catálogo e da Reativação).
		const liberadas = await filiais.permitidas(req)
		let compras = { bloqueado: true, mensagem: avisoUltimaCompra }
		if (verUltimaCompra && liberadas === null) {
			compras = { ultima: c.ultima_compra, valor_ultima: Number(c.valor_ult_compra) || 0, primeira: c.primeira_compra }
		} else if (verUltimaCompra) {
			const regra = require('../../utils/compras_cliente')
			const [u] = await publico.query(`
				SELECT ${regra.dataIso('MAX(nf.DATA_EMISSAO)')} ultima, ${regra.dataIso('MIN(nf.DATA_EMISSAO)')} primeira,
				       (SELECT nf.TOTAL_NF ${regra.DE(ctxCompras.filialNf)} AND nf.CODIGO_CLI_FOR = :codigo ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 1) valor_ultima
				  ${regra.DE(ctxCompras.filialNf)} AND nf.CODIGO_CLI_FOR = :codigo`,
			{ replacements: { codigo }, type: QueryTypes.SELECT })
			compras = { ultima: (u && u.ultima) || null, valor_ultima: Number(u && u.valor_ultima) || 0, primeira: (u && u.primeira) || null }
		}

		// Resumo financeiro com as regras do Contas a receber
		const acesso = await require('../financeiro/contas_receber').acessoRecebimentos(req)
		let financeiro
		if (!acesso.permitido) {
			financeiro = { bloqueado: true, mensagem: avisoPermissao('consultar o contas a receber', PERMISSAO_FINANCEIRO) }
		} else {
			const proprio = require('../financeiro/contas_receber').condicaoAcesso(acesso, 'cr')
			const [f] = await publico.query(`
				SELECT COALESCE(SUM(cr.VALOR), 0) a_receber, COUNT(*) titulos,
				       COALESCE(SUM(IF(cr.VENCIMENTO < CURDATE(), cr.VALOR, 0)), 0) vencido, SUM(cr.VENCIMENTO < CURDATE()) titulos_vencidos,
				       MIN(IF(cr.VENCIMENTO < CURDATE(), cr.VENCIMENTO, NULL)) vencido_desde
				  FROM ${bancoEmpresa.banco('financeiro')}.ct_receb cr
				 WHERE cr.CLIENTE = :codigo AND (cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01') AND IFNULL(cr.AGRUP_DESTINO, 0) = 0${proprio}${await filiais.condicao(req, 'cr.FILIAL')}`,
			{ replacements: { codigo, usuario: Number(req.userId) || 0 }, type: QueryTypes.SELECT })
			financeiro = {
				a_receber: Number(f.a_receber) || 0, titulos: Number(f.titulos) || 0, vencido: Number(f.vencido) || 0,
				titulos_vencidos: Number(f.titulos_vencidos) || 0,
				vencido_desde: f.vencido_desde ? String(f.vencido_desde instanceof Date ? f.vencido_desde.toISOString() : f.vencido_desde).slice(0, 10) : null,
				credito: Number(c.credito) || 0, credito_liberado: Number(c.credito_liberado) || 0,
				so_os_seus: acesso.restritoAoProprio,
			}
		}
		delete c.ultima_compra; delete c.valor_ult_compra; delete c.primeira_compra; delete c.credito; delete c.credito_liberado
		// filiais: null = todas as empresas; senão, os códigos das liberadas (a prévia avisa que os números são só delas)
		res.json({ ...c, codigo: helper.verificarCodificarPk(c.codigo), vendedor_id: helper.verificarCodificarPk(c.vendedor_id), contato: contato || null, compras, financeiro, filiais: liberadas })
	} catch (erro) {
		console.log(erro)
		res.status(500).json({ message: 'Erro ao montar o resumo do cliente.' })
	}
}

module.exports.informacoes = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0
		const [linha] = await publico.query('SELECT * FROM cad_clie WHERE CODIGO = :codigo', { replacements: { codigo }, type: QueryTypes.SELECT })
		if (!linha) return res.status(404).json({ message: 'Cliente não encontrado.' })
		if (String(linha.VENDEDOR || 0) !== String(req.userId) && !await acessoTotal(req, P.detalhesOutros)) {
			return semPermissao(res, 'consultar clientes de outros vendedores', 'Consultar detalhes de clientes de outros vendedores (001.22)')
		}
		const colunas = await publico.query(
			`SELECT COLUMN_NAME coluna, COLUMN_TYPE tipo, COLUMN_COMMENT comentario FROM information_schema.COLUMNS
			  WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'cad_clie' ORDER BY ORDINAL_POSITION`,
			{ replacements: { banco: bancoEmpresa.prefixo() + '_publico' }, type: QueryTypes.SELECT }
		)
		// Credenciais (ex.: SENHA do portal do cliente) aparecem só como protegidas
		res.json({ data: colunas.map((c) => ehCredencial(c.coluna) ? { ...c, valor: null, protegido: true } : { ...c, valor: linha[c.coluna] }) })
	} catch (erro) {
		console.log(erro)
		res.status(500).json({ message: erro.message || 'Erro ao consultar as informações do cliente.' })
	}
}

/**
 * Converte o lead no cliente recém-cadastrado (cad_clie.LIG_ID_LEAD, lead SITUACAO 'True' e DATA_CONVERSAO, histórico e
 * log), na transação do banco principal. Devolve null ou o aviso, se o lead foi convertido por outro usuário no meio.
 */
async function converterLead(req, leadId, cliente) {
	const principal = require('../../databases/sq_principal')
	const lead = require('../crm/lead')
	let aviso = null
	await principal.transaction(async (transaction) => {
		const conferido = await lead.conferirConversao(req, leadId, cliente.codigo, transaction)
		if (conferido.status) { aviso = conferido.message; return }
		await lead.marcarConvertido(req, leadId, conferido.cliente, transaction)
	})
	if (!aviso) {
		await auditoria.registrar(req, {
			tabela: 'crm_lead', entidade: 'Lead', rotulos: { convertido: 'Convertido', cliente: 'Cliente' }, registroId: leadId, acao: 'A',
			antes: { convertido: 'Não', cliente: '' }, depois: { convertido: 'Sim', cliente: `${cliente.codigo} - ${cliente.nome || ''}`.trim() },
		})
	}
	return aviso
}

module.exports.create = async function (req, res) {
	if (!await pode(P.novo, req)) return semPermissao(res, 'cadastrar clientes', 'Novo (001.02)')
	try{
		const body = req.body || {}
		// Cliente cadastrado a partir de um lead do CRM (conversão): 191.07, lead visível e ainda não convertido
		const leadId = Number(body.lead) || 0
		if (leadId) {
			const regrasLead = require('../crm/lead_regras')
			if (!await regrasLead.pode(req, '07')) return res.status(403).json({ message: regrasLead.mensagemPermissao('07') })
			const conferido = await require('../crm/lead').conferirConversao(req, leadId)
			if (conferido.status) return res.status(conferido.status).json({ message: conferido.message })
		}
		// Vendedor sem a 001.14 cadastra o cliente na própria carteira
		const vendedor = String(req.tipo || '').trim().toUpperCase() === 'V'
		if (vendedor && req.supervisor !== 'S' && !await helper.verificarPermissao(P.vendedor, req.userId)) body.vendedor_id = req.userId
		// Valores iniciais dos parâmetros: vendedor que cadastra, consumidor final e limite de crédito padrão
		const regras = await parametrosCliente.regras()
		if (vendedor && regras.vincular_vendedor && !Number(body.vendedor_id)) body.vendedor_id = req.userId
		if (body.consumidor_final === undefined) body.consumidor_final = regras.consumidor_final_padrao ? 'S' : 'N'
		if (!body.pais) body.pais = '1058'
		if (body.limite_credito === undefined && regras.limite_credito_padrao) body.limite_credito = regras.limite_credito_padrao

		const { dados, problemas, listas, projuris: pj } = await montarDados(body, null, regras)
		const listasComplemento = await complemento.validar(body, problemas, { req, doc: dados.doc })
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') })
		const negado = await conferirPermissoesEspeciais(req, res, dados, null)
		if (negado) return negado
		for (const p of await complemento.permissoesNecessarias(null, listasComplemento)) if (!await pode(p.codigo, req)) return semPermissao(res, p.acao, p.funcao)

		dados.ativo = dados.ativo === 'N' ? 'N' : 'S'
		// Dados adicionais ficam fora do model: gravados depois de criar o cliente
		adicionais.recadastro(dados, null)
		const extras = adicionais.separar(dados)
		// Campos obrigatórios no model que não vieram: vazio ou 0, como o desktop grava
		for (const [nome, attr] of Object.entries(Cliente.rawAttributes)) {
			if (nome === 'codigo' || attr.allowNull !== false || dados[nome] !== undefined) continue
			dados[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(attr.type.key) ? 0 : ''
		}
		if (!Array.isArray(dados.subregioes)) dados.subregioes = []
		if (!Array.isArray(dados.contatos)) dados.contatos = []
		const cliente = await ClienteService.create(dados)
		await cadastro.gravarListas(cliente.codigo, listas)
		await adicionais.gravar(cliente.codigo, extras)
		await complemento.gravar(cliente.codigo, listasComplemento)
		if (pj.veio && pj.valor !== null) await projuris.gravar(publico, TABELA_CLIENTE(), 'CODIGO', Number(helper.verificarDecodificarPk(cliente.codigo)) || 0, pj.valor)
		const optOut = xkeychatVinculos.optOutDoCorpo(body)
		if (optOut.veio) await xkeychatVinculos.gravarCliente(helper.verificarDecodificarPk(cliente.codigo), optOut.valor)
		await auditoria.registrar(req, { ...LOG, registroId: cliente.codigo, acao: 'I', depois: await paraLog(cliente), descricao: cliente.apelido || cliente.nome })
		// Mercos: fila do envio, como o desktop ao gravar (services/integracao/mercos/enfileirar.js)
		await mercosFila().aoGravarCliente(Number(helper.verificarDecodificarPk(cliente.codigo)) || 0, { tabelas: !!listas.tabelas, formas: !!listas.formas })
		if (leadId) {
			// Liga o cliente ao lead e marca o lead convertido numa transação (o cadastro do cliente já foi gravado pelo serviço)
			const aviso = await converterLead(req, leadId, { codigo: Number(helper.verificarDecodificarPk(cliente.codigo)) || 0, nome: cliente.apelido || cliente.nome })
			if (aviso) return res.json({ ...(cliente.toJSON ? cliente.toJSON() : cliente), lead_aviso: aviso })
		}
		res.json(cliente)
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

module.exports.update = async function (req, res) {
	if (!await pode(P.alterar, req)) return semPermissao(res, 'alterar clientes', 'Alterar (001.03)')
	try{
		const codigo = Number(helper.verificarDecodificarPk(req.params.id || (req.body || {}).codigo))
		const atual = await Cliente.findOne({ where: { codigo }, raw: true })
		if (!atual) return res.status(404).json({ message: `Cliente ${req.params.id} não encontrado.` })
		Object.assign(atual, await adicionais.ler(codigo))
		if (String(atual.vendedor_id || 0) !== String(req.userId) && !await acessoTotal(req, P.outrosVendedores)) {
			return semPermissao(res, 'alterar clientes de outros vendedores', 'Ver clientes de outros vendedores (001.18)')
		}

		const regras = await parametrosCliente.regras()
		const { dados, problemas, listas, projuris: pj } = await montarDados(req.body || {}, atual, regras)
		const listasComplemento = await complemento.validar(req.body || {}, problemas, { req, codigo, doc: dados.doc || atual.doc })
		if (problemas.length) return res.status(422).json({ message: problemas.join('; ') })
		const negado = await conferirPermissoesEspeciais(req, res, dados, atual)
		if (negado) return negado
		for (const p of await complemento.permissoesNecessarias(codigo, listasComplemento)) if (!await pode(p.codigo, req)) return semPermissao(res, p.acao, p.funcao)

		const antes = await paraLog(atual)
		dados.codigo = codigo
		adicionais.recadastro(dados, atual, (req.body || {}).nome !== undefined)
		const extras = adicionais.separar(dados)
		let cliente = await ClienteService.update(dados)
		await cadastro.gravarListas(codigo, listas)
		await adicionais.gravar(codigo, extras)
		await complemento.gravar(codigo, listasComplemento)
		if (pj.veio) await projuris.gravar(publico, TABELA_CLIENTE(), 'CODIGO', codigo, pj.valor)
		// "Não receber mensagens por WhatsApp" (XKEYchat): fora do model, ver services/integracao/xkeychat_vinculos.js
		const optOut = xkeychatVinculos.optOutDoCorpo(req.body || {})
		if (optOut.veio) await xkeychatVinculos.gravarCliente(codigo, optOut.valor)
		// Troca de vendedor entra no mesmo histórico que o desktop grava
		const depois = await Cliente.findOne({ where: { codigo }, raw: true })
		await require('./cliente_acoes').registrarTrocaVendedor(req, codigo, atual.vendedor_id, depois && depois.vendedor_id).catch((e) => console.error('Histórico de vendedor:', e.message))
		// Parâmetro "alteração dinâmica de vendedor": o usuário confirmou trocar também os clientes da mesma rede/grupo
		if (req.body.alterar_vendedor_rede === true && regras.alteracao_dinamica_vendedor && depois && String(depois.vendedor_id) !== String(atual.vendedor_id)) {
			cliente.clientes_rede_alterados = await cadastro.trocarVendedorDaRede(req, codigo, depois.rede_grupo_id, Number(depois.vendedor_id) || 0)
		}
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: await paraLog(await Cliente.findOne({ where: { codigo }, raw: true })), descricao: atual.apelido || atual.nome })
		// Mercos: fila do envio, como o desktop ao gravar (tabelas, formas e vendedor só quando mudaram)
		await mercosFila().aoGravarCliente(codigo, { tabelas: !!listas.tabelas, formas: !!listas.formas, vendedorAnterior: Number(atual.vendedor_id) || 0, vendedorNovo: Number(depois && depois.vendedor_id) || 0 })
		cliente.codigo = helper.verificarCodificarPk(cliente.codigo)
		cliente.vendedor_id = helper.verificarCodificarPk(cliente.vendedor_id)
		res.json(cliente);
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}

// Exclusão: cliente com movimento (notas, pedidos, financeiro, contratos...) não pode ser excluído
module.exports.delete = async function (req, res) {
	if (!await pode(P.excluir, req)) return semPermissao(res, 'excluir clientes', 'Excluir (001.04)')
	try{
		const codigos = String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0)
		const clientes = await Cliente.findAll({ where: { codigo: { [Op.in]: codigos } }, raw: true })
		if (!clientes.length) return res.status(404).json({ message: 'Cliente(s) não encontrado(s).' })
		if (clientes.some((c) => String(c.vendedor_id || 0) !== String(req.userId)) && !await acessoTotal(req, P.outrosVendedores)) {
			return semPermissao(res, 'excluir clientes de outros vendedores', 'Ver clientes de outros vendedores (001.18)')
		}

		const emUso = []
		for (const c of clientes) {
			const usos = []
			for (const uso of USOS()) {
				try {
					const [linha] = await publico.query(uso.sql, { replacements: { codigo: c.codigo }, type: QueryTypes.SELECT })
					if (linha && Number(linha.qtd) > 0) usos.push(`${uso.nome} (${linha.qtd})`)
				} catch (erro) {
					// Tabela que não existe neste cliente: não há uso a conferir
					if (!/ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR/.test(erro && erro.original ? erro.original.code : '')) throw erro
				}
			}
			if (usos.length) emUso.push(`Cliente ${c.codigo} (${c.apelido || c.nome}): ${usos.join(', ')}`)
		}
		if (emUso.length) return res.status(409).json({ message: `Cliente com movimento não pode ser excluído; inative-o. ${emUso.join('; ')}` })

		const logs = []
		for (const c of clientes) logs.push({ codigo: c.codigo, antes: await paraLog(c), nome: c.apelido || c.nome })
		const codigosMercos = await mercosFila().codigosNaMercos('CLIENTE', codigos)
		await publico.transaction(async (transaction) => {
			await ClienteContato.destroy({ where: { cliente_id: { [Op.in]: codigos } }, transaction })
			await ClienteSubregiao.destroy({ where: { cliente_id: { [Op.in]: codigos } }, transaction })
			for (const sql of [
				'DELETE FROM cli_ativ WHERE CLIENTE IN (:codigos)',
				'DELETE FROM tabprecos_cliente WHERE CLIENTE IN (:codigos)',
				'DELETE FROM cliente_formas_pagamento WHERE CLIENTE_ID IN (:codigos)',
				'DELETE FROM cliente_tipos_recebimento WHERE CLIENTE_ID IN (:codigos)',
				// Sócios, avalistas, especialidades, inscrições adicionais e transação/série (controllers/geral/cliente_complemento.js)
				...complemento.EXCLUIR(),
				// Fotos e anexos do próprio cadastro (controllers/geral/cliente_arquivos.js), como o desktop apaga ao excluir
				'DELETE FROM fotos_clie WHERE CLIENTE IN (:codigos)',
				`DELETE FROM ${PRINCIPAL}.anexos_cliente WHERE LIG_ID_CLIENTE IN (:codigos)`,
			]) await publico.query(sql, { replacements: { codigos }, transaction })
			await Cliente.destroy({ where: { codigo: { [Op.in]: codigos } }, transaction })
		})
		for (const l of logs) await auditoria.registrar(req, { ...LOG, registroId: l.codigo, acao: 'E', antes: l.antes, descricao: l.nome })
		await mercosFila().aoExcluir('CLIENTE', codigosMercos)
		res.json({ message: `${clientes.length} cliente(s) removido(s).` })
	}catch(erro){
		console.log(erro)
		res.status(500).send({ erro: erro.message || erro })
	}
}
