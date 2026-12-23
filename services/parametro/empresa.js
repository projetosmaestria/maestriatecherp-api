const Op = require('sequelize').Op;
const { QueryTypes } = require('sequelize');
const Empresa = require('../../models/parametro/empresa');
const UsuarioFilial = require('../../models/vendas/usuario_filial');
const ParametroCampos = require('../../models/parametro/parametro_web_campos');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { ieValida } = require('../../utils/inscricao_estadual');
const { colunasExistentes } = require('../../utils/parametros_cliente');

/*
 * Cadastro de empresas (filiais) — tabela principal.empresas, a mesma do SAX desktop (Empresas / CadEmpresa).
 *
 * Quem vê uma empresa: as liberadas ao usuário em Colaboradores > Liberação de filial (utils/filiais_usuario.js;
 * supervisor e acesso restrito veem todas) e, quando o token da API restringe as empresas
 * (permitir_todas_empresas = 'N'), só as do token.
 *
 * O formato de GET /empresa e GET /empresa/:id não muda (usado por ~70 telas, pelos PDFs e pelo aplicativo).
 * A tela de cadastro usa rotas próprias: /empresa/lista, /empresa/:id/cadastro e /empresa/:id/resumo.
 */

const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const dig = (t) => String(t || '').replace(/\D/g, '');

/* ------------------------------------------------------------------ acesso */

/** Empresas liberadas pelo token da API: null (todas) ou lista de códigos. */
function empresasDoToken(tokenApi) {
	if (!tokenApi || tokenApi.permitir_todas_empresas !== 'N') return null;
	return (Array.isArray(tokenApi.empresas) ? tokenApi.empresas : []).map((e) => Number(e.empresa_id)).filter(Number.isInteger);
}

/** Códigos que o usuário pode ver (null = todos), juntando a liberação de filial e o token da API. */
async function codigosPermitidos(req) {
	const doUsuario = await filiais.permitidas(req);
	const doToken = empresasDoToken(req && req.token_api);
	if (doUsuario === null) return doToken;
	if (doToken === null) return doUsuario;
	return doUsuario.filter((c) => doToken.includes(c));
}

async function liberada(req, codigo) {
	const lista = await codigosPermitidos(req);
	return lista === null || lista.includes(Number(codigo));
}

/* ------------------------------------------------------------------ GET /empresa (formato antigo) */

module.exports.list = async function (params, req) {
	const where = helper.tratarBuscaTextoOuCodigo(params.texto, ['filial', 'razao_social', 'nome_fantasia', 'cnpj', 'cidade'], [], 'filial');
	if (typeof params.situacao !== 'undefined' && params.situacao !== '') where.push({ situacao: params.situacao });

	const permitidos = await codigosPermitidos(req);
	// Condições em lista usam o nome da COLUNA (FILIAL): o Sequelize não mapeia atributos dentro de listas
	if (permitidos !== null) where.push({ filial: { [Op.in]: permitidos.length ? permitidos : [-1] } });

	const condicao = helper.criaCondicaoLista(params, where);
	const usuario = Number(req && req.userId) || 0;
	const verTodas = req && (req.restrito || req.supervisor === 'S');
	// Liberação do usuário (prioridade da Liberação de filial na ordem); supervisor vê todas
	condicao.include = { model: UsuarioFilial, as: 'usuario_filial', where: { id_usuario: usuario }, required: !verTodas };
	if (!verTodas) condicao.order.unshift([{ model: UsuarioFilial, as: 'usuario_filial' }, 'prioridade', 'ASC']);
	condicao.subQuery = false;

	const total = await Empresa.count({ where });
	const empresas = await Empresa.findAll(condicao);
	empresas.total = total;
	return empresas;
};

// Campos de "Pedidos" do SAX Web (Parâmetros da empresa > SAX Web). Sem linha gravada vale o padrão;
// a linha só é criada quando alguém grava (PUT /campos).
const CAMPOS_PADRAO = [
	['bloco_produtos', 'Bloco de Produtos', 'S'], ['bloco_servicos', 'Bloco de serviços', 'S'], ['centro_custo', 'Centro de custo', 'S'],
	['complemento', 'Dados Complementares', 'S'], ['intermediador_marketplace', 'Marketplace Intermediador', 'S'],
	['intermediador_pagamento', 'Intermediador de pagamentos', 'S'], ['serie', 'Séries', 'S'], ['tipo_pedido', 'Tipo de pedido', 'S'],
	['solicitar_separacao', 'Solicitar Separação', 'N'],
];
module.exports.CAMPOS_PADRAO = CAMPOS_PADRAO;

/** Identificador das linhas padrão ainda não gravadas: "padrao-<empresa>-<modulo>-<campo>". */
const idPadrao = (empresa, modulo, campo) => `padrao-${empresa}-${modulo}-${campo}`;
module.exports.lerIdPadrao = (id) => {
	const m = /^padrao-(\d+)-([a-z_]+)-([a-z_]+)$/.exec(String(id || ''));
	return m ? { id_empresa: Number(m[1]), modulo: m[2], campo: m[3] } : null;
};

async function camposDaEmpresa(codigo) {
	const gravados = await ParametroCampos.findAll({ where: { id_empresa: codigo }, order: [['modulo', 'asc'], ['id', 'asc']] });
	const lista = gravados.map((c) => c.get({ plain: true }));
	for (const [campo, descricao, ativo] of CAMPOS_PADRAO) {
		if (!lista.some((c) => c.modulo === 'sales' && c.campo === campo)) {
			lista.push({ id: idPadrao(codigo, 'sales', campo), id_empresa: codigo, modulo: 'sales', campo, descricao, ativo });
		}
	}
	// Mesma ordem de antes (padrão do SAX Web), gravados ou não
	const ordem = (c) => { const i = CAMPOS_PADRAO.findIndex(([campo]) => campo === c.campo); return c.modulo === 'sales' && i >= 0 ? i : 100; };
	return lista.sort((a, b) => String(a.modulo).localeCompare(String(b.modulo)) || ordem(a) - ordem(b));
}

/** GET /empresa/:id — null quando não existe ou não está liberada para o usuário/token. */
module.exports.details = async function (params, req) {
	const codigo = Number(params.codigo) || 0;
	if (!codigo || (req && !(await liberada(req, codigo)))) return null;
	const empresa = await Empresa.findOne({ where: { codigo } });
	if (!empresa) return null;
	const dados = empresa.dataValues;
	dados.parametro_campos = await camposDaEmpresa(Number(dados.codigo));
	// Setor padrão dos pedidos e setores que valem para a empresa (aplicativo e orçamento web já vêm com o setor)
	Object.assign(dados, await require('../vendas/setor_pedido').daEmpresa(Number(dados.codigo)).catch(() => ({})));
	return dados;
};

/* ------------------------------------------------------------------ cadastro (tela) */

// Colunas que a tela lê e grava (lista branca). Senhas e tokens ficam fora: a senha do e-mail é tratada à parte.
const CADASTRO = {
	// Identificação
	razao_social: 'RAZAO_SOCIAL', nome_fantasia: 'NOME_FANTASIA', nome_reduz: 'NOME_REDUZ', ativ_empr: 'ATIV_EMPR',
	situacao: 'SITUACAO', data_cadastro: 'DATA_CADASTRO',
	// Fiscal
	cnpj: 'CNPJ', inscricao: 'INSCRICAO', cmc: 'CMC', contrib: 'CONTRIB', regime_tribut: 'REGIME_TRIBUT',
	regime_tribut_servico: 'REGIME_TRIBUT_SERVICO', lucro: 'LUCRO', cnae: 'CNAE', suframa: 'SUFRAMA',
	// Endereço
	cep: 'CEP', endereco: 'ENDERECO', numero: 'NUMERO', complemento: 'COMPLEMENTO', bairro: 'BAIRRO', cidade: 'CIDADE',
	estado: 'ESTADO', cod_cidade_ibge: 'COD_CIDADE_IBGE',
	// Contato
	telefone: 'TELEFONE', fax: 'FAX', site: 'SITE', email: 'EMAIL',
	// Certificado (o vencimento é lido do certificado pelo desktop)
	data_vencimento_certificado: 'DATA_VENCIMENTO_CERTIFICADO', avisa_vencimento_certificado: 'AVISA_VENCIMENTO_CERTIFICADO', dias_certificado: 'DIAS_CERTIFICADO',
	// Contador
	nome_con: 'NOME_CON', crc_con: 'CRC_CON', cpf_con: 'CPF_CON', cnpj_con: 'CNPJ_CON', cep_con: 'CEP_CON', end_con: 'END_CON',
	num_con: 'NUM_CON', com_con: 'COM_CON', bai_con: 'BAI_CON', cid_con: 'CID_CON', est_con: 'EST_CON', cod_cidcon_ibge: 'COD_CIDCON_IBGE',
	tel_con: 'TEL_CON', cel_con: 'CEL_CON', fax_con: 'FAX_CON', ema_con: 'EMA_CON',
	// Mensagens dos documentos
	msg1: 'MSG1', msg2: 'MSG2', msg3: 'MSG3', garantia: 'GARANTIA', validade: 'VALIDADE', observacoes: 'OBSERVACOES',
	// Decimais
	decimal_prod_unit: 'DECIMAL_PROD_UNIT', decimal_prod_qtde: 'DECIMAL_PROD_QTDE',
	decimal_prod_unit_compras: 'DECIMAL_PROD_UNIT_COMPRAS', decimal_prod_qtde_compras: 'DECIMAL_PROD_QTDE_COMPRAS',
	decimal_prod_unit_vendas: 'DECIMAL_PROD_UNIT_VENDAS', decimal_prod_qtde_vendas: 'DECIMAL_PROD_QTDE_VENDAS',
	decimal_prod_unit_servico: 'DECIMAL_PROD_UNIT_SERVICO', decimal_prod_qtde_servico: 'DECIMAL_PROD_QTDE_SERVICO',
	// E-mail de envio (fiscal) e do financeiro — as senhas não entram aqui
	nome_email: 'NOME_EMAIL', host_email: 'HOST_EMAIL', usuario_email: 'USUARIO_EMAIL', porta_email: 'PORTA_EMAIL', autent_email: 'AUTENT_EMAIL',
	host_email_finan: 'HOST_EMAIL_FINAN', usuario_email_finan: 'USUARIO_EMAIL_FINAN', porta_email_finan: 'PORTA_EMAIL_FINAN', autent_email_finan: 'AUTENT_EMAIL_FINAN',
	tls_financeiro: 'TLS_FINANCEIRO', tls_financeiro_tipo: 'TLS_FINANCEIRO_TIPO',
	// E-mail de orçamentos e pedidos (CadEmpresa.pas, aba E-mail > Orçamento; services/vendas/orcamento_email.js)
	nome_email_orcamento: 'NOME_EMAIL_ORCAMENTO', host_email_orcamento: 'HOST_EMAIL_ORCAMENTO', porta_email_orcamento: 'PORTA_EMAIL_ORCAMENTO',
	usuario_email_orcamento: 'USUARIO_EMAIL_ORCAMENTO', autenticacao_email_orcamento: 'AUTENTICACAO_EMAIL_ORCAMENTO', tls_orcamento: 'TLS_ORCAMENTO',
	tls_orcamento_tipo: 'TLS_ORCAMENTO_TIPO', assinatura_email_orcamento: 'ASSINATURA_EMAIL_ORCAMENTO', tipo_config_email_orcamento: 'TIPO_CONFIG_EMAIL_ORCAMENTO',
};
// Somente leitura na tela (o desktop é quem grava)
const SO_LEITURA = new Set(['data_cadastro', 'data_vencimento_certificado']);
// Senhas que a tela pode trocar (nunca devolvidas: só acesso_email*_configurado; o filtro de credenciais da API
// remove das respostas qualquer chave com "senha")
const SENHAS = { senha_email: 'SENHA_EMAIL', senha_email_finan: 'SENHA_EMAIL_FINAN', senha_email_orcamento: 'SENHA_EMAIL_ORCAMENTO' };
// Campo *_configurado de cada senha (a tela mostra "configurada" sem receber a senha)
const SENHA_CONFIGURADA = { senha_email: 'acesso_email_configurado', senha_email_finan: 'acesso_email_finan_configurado', senha_email_orcamento: 'acesso_email_orcamento_configurado' };
module.exports.SENHA_CONFIGURADA = SENHA_CONFIGURADA;
module.exports.CADASTRO = CADASTRO;

const ROTULOS = {
	razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', nome_reduz: 'Nome reduzido', ativ_empr: 'Tipo da empresa', situacao: 'Situação',
	cnpj: 'CNPJ', inscricao: 'Inscrição estadual', cmc: 'Inscrição municipal', contrib: 'Contribuinte de ICMS', regime_tribut: 'Regime tributário',
	regime_tribut_servico: 'Regime tributário (serviços)', lucro: 'Lucro', cnae: 'CNAE', suframa: 'SUFRAMA',
	cep: 'CEP', endereco: 'Logradouro', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', cod_cidade_ibge: 'Código IBGE',
	telefone: 'Telefone', fax: 'Fax', site: 'Site', email: 'E-mail',
	avisa_vencimento_certificado: 'Avisar o vencimento do certificado', dias_certificado: 'Dias de antecedência do aviso',
	nome_con: 'Contador', crc_con: 'CRC do contador', cpf_con: 'CPF do contador', cnpj_con: 'CNPJ do escritório', cep_con: 'CEP do contador',
	end_con: 'Logradouro do contador', num_con: 'Número do contador', com_con: 'Complemento do contador', bai_con: 'Bairro do contador',
	cid_con: 'Cidade do contador', est_con: 'UF do contador', cod_cidcon_ibge: 'Código IBGE do contador', tel_con: 'Telefone do contador',
	cel_con: 'Celular do contador', fax_con: 'Fax do contador', ema_con: 'E-mail do contador',
	msg1: 'Mensagem 1', msg2: 'Mensagem 2', msg3: 'Mensagem 3', garantia: 'Texto de garantia', validade: 'Texto de validade', observacoes: 'Observações',
	decimal_prod_unit: 'Decimais do valor unitário', decimal_prod_qtde: 'Decimais da quantidade',
	decimal_prod_unit_compras: 'Decimais do valor unitário (compras)', decimal_prod_qtde_compras: 'Decimais da quantidade (compras)',
	decimal_prod_unit_vendas: 'Decimais do valor unitário (vendas)', decimal_prod_qtde_vendas: 'Decimais da quantidade (vendas)',
	decimal_prod_unit_servico: 'Decimais do valor unitário (serviços)', decimal_prod_qtde_servico: 'Decimais da quantidade (serviços)',
	nome_email: 'Nome do remetente', host_email: 'Servidor de e-mail (SMTP)', usuario_email: 'Usuário do e-mail', porta_email: 'Porta do e-mail',
	autent_email: 'Servidor exige autenticação', senha_email: 'Senha do e-mail',
	host_email_finan: 'Servidor de e-mail do financeiro', usuario_email_finan: 'Usuário do e-mail do financeiro', porta_email_finan: 'Porta do e-mail do financeiro',
	autent_email_finan: 'E-mail do financeiro exige autenticação', senha_email_finan: 'Senha do e-mail do financeiro',
	tls_financeiro: 'Conexão segura (TLS) do e-mail do financeiro', tls_financeiro_tipo: 'Tipo de conexão segura do e-mail do financeiro',
	nome_email_orcamento: 'Nome do remetente dos orçamentos', host_email_orcamento: 'Servidor de e-mail dos orçamentos (SMTP)',
	porta_email_orcamento: 'Porta do e-mail dos orçamentos', usuario_email_orcamento: 'Usuário do e-mail dos orçamentos',
	autenticacao_email_orcamento: 'E-mail dos orçamentos exige autenticação', senha_email_orcamento: 'Senha do e-mail dos orçamentos',
	tls_orcamento: 'Conexão segura (TLS) do e-mail dos orçamentos', tls_orcamento_tipo: 'Tipo de conexão segura do e-mail dos orçamentos',
	assinatura_email_orcamento: 'Assinatura do e-mail dos orçamentos', tipo_config_email_orcamento: 'Formato do e-mail dos orçamentos',
	logomarca: 'Logomarca', logonfe: 'Logo da NF-e',
};
module.exports.ROTULOS = ROTULOS;

const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};

/** Dados do formulário (lista branca), com as senhas só como *_configurado e as logos só como presença. */
module.exports.cadastro = async function (codigo) {
	// Bases de clientes antigos podem não ter todas as colunas: as ausentes voltam nulas e não são gravadas
	const existentes = new Set(await colunasExistentes('empresas', [...Object.values(CADASTRO), ...Object.values(SENHAS), 'ATIVO', 'LOGONFE']));
	const colunas = Object.entries(CADASTRO).map(([k, c]) => (existentes.has(c) ? `e.${c} \`${k}\`` : `NULL \`${k}\``)).join(', ');
	const [linha] = await consultar(`SELECT e.FILIAL codigo, ${colunas},
			${existentes.has('ATIVO') ? "COALESCE(e.ATIVO, 'S')" : "'S'"} ativo,
			${existentes.has('SENHA_EMAIL') ? "(TRIM(COALESCE(e.SENHA_EMAIL, '')) <> '')" : '0'} acesso_email_configurado,
			${existentes.has('SENHA_EMAIL_FINAN') ? "(TRIM(COALESCE(e.SENHA_EMAIL_FINAN, '')) <> '')" : '0'} acesso_email_finan_configurado,
			${existentes.has('SENHA_EMAIL_ORCAMENTO') ? "(TRIM(COALESCE(e.SENHA_EMAIL_ORCAMENTO, '')) <> '')" : '0'} acesso_email_orcamento_configurado,
			(e.LOGOMARCA IS NOT NULL AND LENGTH(e.LOGOMARCA) > 0) logomarca_configurada,
			${existentes.has('LOGONFE') ? '(e.LOGONFE IS NOT NULL AND LENGTH(e.LOGONFE) > 0)' : '0'} logonfe_configurada
		FROM empresas e WHERE e.FILIAL = :codigo`, { codigo });
	if (!linha) return null;
	Object.defineProperty(linha, '_colunas', { value: existentes, enumerable: false });
	for (const k of ['acesso_email_configurado', 'acesso_email_finan_configurado', 'acesso_email_orcamento_configurado', 'logomarca_configurada', 'logonfe_configurada']) linha[k] = Number(linha[k]) === 1;
	linha.data_cadastro = dataIso(linha.data_cadastro);
	linha.data_vencimento_certificado = dataIso(linha.data_vencimento_certificado);
	// Série/ambiente da NF-e e o certificado (só leitura; ficam no desktop)
	const [nfe] = await consultar(`SELECT AMBIENTE ambiente, TRIM(CERTIFICADO) certificado FROM param_nfe WHERE FILIAL = :codigo ORDER BY CODIGO LIMIT 1`, { codigo }).catch(() => []);
	linha.ambiente_nfe = nfe ? Number(nfe.ambiente) : null;
	linha.certificado_configurado = !!(nfe && nfe.certificado);
	linha.series = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(SERIE) serie, MOD_SINTEGRA modelo, ULT_NF ultima FROM series
		WHERE FILIAL = :codigo AND GERAR = 'S' AND ORIGEM = 'P' ORDER BY NOME`, { codigo }).catch(() => []);
	return linha;
};

/* ------------------------------------------------------------------ validação e gravação */

class ErroValidacao extends Error {
	constructor(problemas) { super(problemas.join('; ')); this.problemas = problemas; }
}
module.exports.ErroValidacao = ErroValidacao;

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO', 'EX'];
// Tamanho das colunas (o banco corta em silêncio; a API avisa)
const TAMANHOS = {
	razao_social: 50, nome_fantasia: 50, nome_reduz: 15, cnpj: 20, inscricao: 20, cmc: 20, cnae: 9, suframa: 9,
	cep: 9, endereco: 100, numero: 10, complemento: 100, bairro: 100, cidade: 50, telefone: 15, fax: 15, site: 50, email: 50,
	nome_con: 200, crc_con: 15, cpf_con: 20, cnpj_con: 20, cep_con: 9, end_con: 100, num_con: 10, com_con: 100, bai_con: 50, cid_con: 100,
	tel_con: 15, cel_con: 15, fax_con: 15, ema_con: 50, msg1: 50, msg2: 50, msg3: 50, garantia: 255, validade: 255, observacoes: 255,
	nome_email: 100, host_email: 100, usuario_email: 50, host_email_finan: 100, usuario_email_finan: 50, senha_email: 50, senha_email_finan: 50,
	nome_email_orcamento: 100, host_email_orcamento: 100, usuario_email_orcamento: 50, senha_email_orcamento: 50, assinatura_email_orcamento: 2000,
};
module.exports.TAMANHOS = TAMANHOS;
const SN = new Set(['contrib', 'avisa_vencimento_certificado', 'autent_email', 'autent_email_finan', 'tls_financeiro', 'autenticacao_email_orcamento', 'tls_orcamento']);
const ENUMS = {
	ativ_empr: ['D', 'I', 'O', 'M', 'E', 'F', 'P', 'R', 'U'], regime_tribut: ['S', 'SE', 'N'], regime_tribut_servico: ['S', 'SE', 'N'],
	lucro: ['P', 'R'], situacao: ['A', 'I'],
	tls_financeiro_tipo: ['utNoTLSSupport', 'utUseImplicitTLS', 'utUseRequireTLS', 'utUseExplicitTLS'],
	tls_orcamento_tipo: ['utNoTLSSupport', 'utUseImplicitTLS', 'utUseRequireTLS', 'utUseExplicitTLS'],
	tipo_config_email_orcamento: ['HTML', 'MATRICIAL'],
};
// Listas com maiúsculas e minúsculas como o desktop grava (não passam por toUpperCase)
const ENUMS_EXATOS = new Set(['tls_financeiro_tipo', 'tls_orcamento_tipo']);
// Casas decimais aceitas pelo desktop: valor unitário 2 a 7, quantidade 0 a 7
const DECIMAIS = Object.keys(CADASTRO).filter((k) => k.startsWith('decimal_'));

function cnpjValido(cnpj) {
	const n = dig(cnpj);
	if (n.length !== 14 || /^(\d)\1+$/.test(n)) return false;
	const calc = (base) => {
		const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
		const r = pesos.reduce((s, p, i) => s + Number(base[i]) * p, 0) % 11;
		return r < 2 ? 0 : 11 - r;
	};
	return calc(n.slice(0, 12)) === Number(n[12]) && calc(n.slice(0, 13)) === Number(n[13]);
}
module.exports.cnpjValido = cnpjValido;

/**
 * Monta o UPDATE a partir do corpo, só com os campos da lista branca. Campos não enviados mantêm o valor atual.
 * Devolve { colunas: { COLUNA: valor }, final } (final = registro como ficará, para validar os obrigatórios).
 */
function montarAlteracao(atual, corpo) {
	const problemas = [];
	const colunas = {};
	const final = { ...atual };

	const existe = (c) => !atual._colunas || atual._colunas.has(c);
	for (const [campo, coluna] of Object.entries(CADASTRO)) {
		if (SO_LEITURA.has(campo) || corpo[campo] === undefined || !existe(coluna)) continue;
		let valor = corpo[campo];
		if (valor === null) valor = '';
		if (typeof valor === 'boolean') valor = valor ? 'S' : 'N';
		valor = String(valor).trim();

		if (SN.has(campo)) valor = valor === 'S' ? 'S' : 'N';
		else if (ENUMS[campo]) {
			if (!ENUMS_EXATOS.has(campo)) valor = valor.toUpperCase();
			// tipo de TLS vazio = automático (pela porta, como o envio decide)
			if (!(valor === '' && ENUMS_EXATOS.has(campo)) && !ENUMS[campo].includes(valor)) { problemas.push(`${ROTULOS[campo]}: valor inválido`); continue; }
		} else if (DECIMAIS.includes(campo)) {
			const n = Number(valor);
			const minimo = campo.includes('_unit') ? 2 : 0;
			if (!Number.isInteger(n) || n < minimo || n > 7) { problemas.push(`${ROTULOS[campo]}: use de ${minimo} a 7 casas`); continue; }
			valor = n;
		} else if (['porta_email', 'porta_email_finan', 'porta_email_orcamento', 'dias_certificado', 'cod_cidade_ibge', 'cod_cidcon_ibge'].includes(campo)) {
			const n = valor === '' ? 0 : Number(valor);
			if (!Number.isInteger(n) || n < 0 || n > 9999999) { problemas.push(`${ROTULOS[campo]}: informe um número inteiro`); continue; }
			if (campo === 'dias_certificado' && n > 365) { problemas.push(`${ROTULOS[campo]}: use até 365 dias`); continue; }
			valor = campo.startsWith('cod_') && n === 0 ? null : n;
		} else if (['estado', 'est_con'].includes(campo)) {
			// Código padronizado: UF em maiúsculas
			valor = valor.toUpperCase();
			if (valor && !UFS.includes(valor)) { problemas.push(`${ROTULOS[campo]}: UF inválida`); continue; }
		}
		if (typeof valor === 'string' && TAMANHOS[campo] && valor.length > TAMANHOS[campo]) {
			problemas.push(`${ROTULOS[campo]}: use até ${TAMANHOS[campo]} caracteres`);
			continue;
		}
		final[campo] = valor;
		colunas[coluna] = valor;
	}

	// Senhas: vazio mantém a atual; "limpar" só com o pedido explícito
	for (const [campo, coluna] of Object.entries(SENHAS)) {
		if (!existe(coluna)) continue;
		if (corpo[`${campo}_limpar`] === true || corpo[`${campo}_limpar`] === 'S') { colunas[coluna] = ''; continue; }
		const valor = corpo[campo] === undefined || corpo[campo] === null ? '' : String(corpo[campo]);
		if (!valor) continue;
		if (valor.length > TAMANHOS[campo]) { problemas.push(`${ROTULOS[campo]}: use até ${TAMANHOS[campo]} caracteres`); continue; }
		colunas[coluna] = valor;
	}
	return { colunas, final, problemas };
}

/** Obrigatórios do desktop (CadEmpresa.btnGravarClick) e coerência dos campos. */
async function validar(final, codigo) {
	const problemas = [];
	const vazio = (v) => !String(v ?? '').trim();
	if (vazio(final.razao_social)) problemas.push('Informe a razão social');
	if (vazio(final.nome_fantasia)) problemas.push('Informe o nome fantasia');
	if (vazio(final.nome_reduz)) problemas.push('Informe o nome reduzido');
	if (dig(final.cep).length !== 8) problemas.push('Informe o CEP com 8 dígitos');
	if (vazio(final.cidade)) problemas.push('Informe a cidade');
	if (vazio(final.estado)) problemas.push('Informe a UF');
	// O CNPJ não é alterado pelo SAX Web (só o suporte): não é validado aqui, para não travar a gravação de cadastros antigos
	if (vazio(final.inscricao)) problemas.push('Informe a inscrição estadual (ou ISENTO)');
	else if (final.contrib === 'S' && !ieValida(final.inscricao, final.estado)) problemas.push(`Inscrição estadual inválida para ${final.estado || 'a UF informada'} (empresa contribuinte de ICMS)`);
	if (vazio(final.cmc)) problemas.push('Informe a inscrição municipal');
	if (!vazio(final.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(final.email).trim())) problemas.push('E-mail inválido');
	if (!vazio(final.ema_con) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(final.ema_con).trim())) problemas.push('E-mail do contador inválido');
	// Conta de orçamentos: servidor preenchido pede porta e o e-mail da empresa (remetente, como o desktop)
	if (!vazio(final.host_email_orcamento)) {
		if (!(Number(final.porta_email_orcamento) > 0)) problemas.push('Informe a porta do e-mail dos orçamentos');
		if (vazio(final.email)) problemas.push('Informe o e-mail da empresa: ele é o remetente dos orçamentos');
	}

	return problemas;
}

/** Grava a alteração da tela. Lança ErroValidacao (422). */
module.exports.atualizar = async function (codigo, corpo, { supervisor }) {
	const atual = await module.exports.cadastro(codigo);
	if (!atual) return null;
	const { colunas, final, problemas } = montarAlteracao(atual, corpo || {});

	// CNPJ: ninguém troca pelo SAX Web (define a empresa do login multiempresa e o cabeçalho dos documentos)
	const trocaCnpj = corpo.cnpj !== undefined && dig(corpo.cnpj) !== dig(atual.cnpj);
	if (trocaCnpj) throw new ErroValidacao(['O CNPJ da empresa não pode ser alterado pelo MaestriaTech: ele define a empresa usada no login e sai no cabeçalho de notas, boletos e relatórios. A troca de CNPJ é feita pelo suporte da MaestriaTech']);
	delete colunas.CNPJ;
	final.cnpj = atual.cnpj;
	// Situação: só supervisor (uma empresa inativa deixa de aparecer nas telas e no login)
	const trocaSituacao = corpo.situacao !== undefined && String(corpo.situacao).toUpperCase() !== String(atual.situacao).toUpperCase();
	if (trocaSituacao && !supervisor) {
		const erro = new Error('situação');
		erro.supervisor = true;
		throw erro;
	}
	if (trocaSituacao && (!atual._colunas || atual._colunas.has('ATIVO'))) colunas.ATIVO = final.situacao === 'I' ? 'N' : 'S';

	problemas.push(...(await validar(final, codigo)));
	if (problemas.length) throw new ErroValidacao(problemas);

	// Logos (base64), já conferidas pelo controller
	for (const logo of ['logomarca', 'logonfe']) {
		const col = logo.toUpperCase();
		if (col === 'LOGONFE' && atual._colunas && !atual._colunas.has(col)) continue;
		if (corpo[`${logo}_remover`] === true) colunas[col] = null;
		else if (corpo[`_${logo}_buffer`]) colunas[col] = corpo[`_${logo}_buffer`];
	}

	if (Object.keys(colunas).length) {
		const sets = Object.keys(colunas).map((c, i) => `${c} = :v${i}`).join(', ');
		const replacements = Object.fromEntries(Object.values(colunas).map((v, i) => [`v${i}`, v]));
		await principal.query(`UPDATE empresas SET ${sets} WHERE FILIAL = :codigo`, { replacements: { ...replacements, codigo } });
	}
	return { trocaCnpj, trocaSituacao, senhas: Object.keys(SENHAS).filter((s) => colunas[SENHAS[s]] !== undefined) };
};

/* ------------------------------------------------------------------ exclusão */

const NOMES_TABELAS = {
	cad_nf: 'nota(s) fiscal(is)', ct_pagar: 'conta(s) a pagar', ct_receb: 'conta(s) a receber', transacoes: 'transação(ões)',
	series: 'série(s)', param_nfe: 'configuração de NF-e', param_nfce: 'configuração de NFC-e', param_nfse: 'configuração de NFS-e',
	param_cte: 'configuração de CT-e', depositos: 'depósito(s)', desc_duplic: 'desconto(s) de duplicata', antec_cartao: 'antecipação(ões) de cartão',
	inventarios: 'inventário(s)', itens_inventario: 'item(ns) de inventário', contratos: 'contrato(s)', ordens_fatur: 'ordem(ns) de faturamento',
	ordem_faturamento_nota_fiscal: 'ordem(ns) de faturamento de nota', lancamento_conta_corrente: 'lançamento(s) de conta corrente',
	aliquota_simples_nacional: 'alíquota(s) do Simples Nacional', config_pdv: 'configuração(ões) de PDV', num_inut_serie: 'inutilização(ões) de numeração',
	rejeicao_nf: 'rejeição(ões) de nota', transacoes_vendedor: 'transação(ões) por vendedor', conciliacao_conciliadora: 'conciliação(ões) de cartões',
};
const nomeTabela = (t) => NOMES_TABELAS[t] || (t.startsWith('integracao_') ? `configuração da integração ${t.replace('integracao_', '').replace(/_/g, ' ')}`
	: `registro(s) em ${t.replace(/_/g, ' ')}`);

/**
 * Onde a empresa é usada: toda tabela com chave estrangeira para empresas (RESTRICT e também CASCADE — a exclusão
 * nunca pode apagar integrações em cascata) e os movimentos sem chave (pedidos, liberação de filial, setores...).
 * Devolve ['3.492 nota(s) fiscal(is)', ...].
 */
module.exports.usos = async function (codigo) {
	const prefixo = bancoEmpresa.prefixo();
	const usos = [];
	const fks = await consultar(`SELECT k.TABLE_SCHEMA esquema, k.TABLE_NAME tabela, k.COLUMN_NAME coluna FROM information_schema.KEY_COLUMN_USAGE k
		WHERE k.REFERENCED_TABLE_SCHEMA = :banco AND k.REFERENCED_TABLE_NAME = 'empresas' ORDER BY k.TABLE_NAME`, { banco: `${prefixo}_principal` });
	const extras = [
		{ esquema: `${prefixo}_principal`, tabela: 'cad_orca', coluna: 'FILIAL', nome: 'pedido(s)/orçamento(s)' },
		{ esquema: `${prefixo}_principal`, tabela: 'usuario_filial', coluna: 'LIG_ID_FILIAL', nome: 'usuário(s) liberado(s) (Liberação de filial)' },
		{ esquema: `${prefixo}_principal`, tabela: 'series', coluna: 'FILIAL' },
		{ esquema: `${prefixo}_principal`, tabela: 'cad_comp', coluna: 'FILIAL', nome: 'pedido(s) de compra' },
		{ esquema: `${prefixo}_principal`, tabela: 'cad_setor', coluna: 'FILIAL', nome: 'setor(es) de estoque' },
	];
	const vistos = new Set();
	for (const u of [...fks, ...extras]) {
		const chave = `${u.esquema}.${u.tabela}.${u.coluna}`;
		if (vistos.has(chave) || /old$|-old/i.test(u.tabela)) continue;
		vistos.add(chave);
		try {
			const [l] = await consultar(`SELECT COUNT(*) qtd FROM \`${u.esquema}\`.\`${u.tabela}\` WHERE \`${u.coluna}\` = :codigo`, { codigo });
			const qtd = Number(l && l.qtd) || 0;
			if (qtd > 0) usos.push(`${qtd.toLocaleString('pt-BR')} ${u.nome || nomeTabela(u.tabela)}`);
		} catch (erro) {
			const c = erro && erro.original ? erro.original.code : '';
			if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR', 'ER_TABLEACCESS_DENIED_ERROR'].includes(c)) throw erro;
		}
	}
	return usos;
};

/** Exclui empresas sem uso (o controller já conferiu) e as configurações só do SAX Web. */
module.exports.excluir = async function (codigos) {
	await principal.transaction(async (t) => {
		await principal.query('DELETE FROM parametro_web_campos WHERE id_empresa IN (:codigos)', { replacements: { codigos }, transaction: t }).catch(() => null);
		await principal.query('DELETE FROM empresa_param_status_separacao WHERE empresa_id IN (:codigos)', { replacements: { codigos }, transaction: t }).catch(() => null);
		await principal.query('DELETE FROM empresa_param_status_conferencia WHERE empresa_id IN (:codigos)', { replacements: { codigos }, transaction: t }).catch(() => null);
		await principal.query('DELETE FROM empresa_parametros WHERE empresa_id IN (:codigos)', { replacements: { codigos }, transaction: t }).catch(() => null);
		await principal.query('DELETE FROM empresas WHERE FILIAL IN (:codigos)', { replacements: { codigos }, transaction: t });
	});
};

module.exports.liberada = liberada;
module.exports.codigosPermitidos = codigosPermitidos;
module.exports.dig = dig;
module.exports.dataIso = dataIso;
module.exports.consultar = consultar;
