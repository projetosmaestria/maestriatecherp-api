const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const roteiro = require('../ppcp/roteiro');
const projuris = require('../../utils/projuris_campo');

/*
 * Cadastro completo do colaborador (cad_vend) para a tela Cadastros > Colaboradores. Leitura e gravação em SQL
 * com a lista branca de campos abaixo (nada que venha na requisição fora dela é gravado). Fica separado do model
 * principal (models/vendas/colaborador.js) para que os dados de recursos humanos não saiam nas respostas de outras
 * rotas nem no token do login. A senha e as credenciais de e-mail/integrações não estão aqui.
 *
 * Grupos: rh = permissão 1011 (Dados de RH do colaborador); supervisor = só supervisor altera; ativacao = 003.07.
 */

const CAMPOS = {
	tipo: { col: 'TIPO', tipo: 'lista', opcoes: ['F', 'I', 'V', 'P', 'T'], rotulo: 'Tipo' },
	nome: { col: 'NOME', max: 50, rotulo: 'Nome / razão social' },
	apelido: { col: 'APELIDO', max: 20, rotulo: 'Apelido (usuário)' },
	cpf: { col: 'CPF', max: 20, rotulo: 'CPF / CNPJ' },
	rg: { col: 'RG', max: 20, rotulo: 'RG / inscrição estadual' },
	data_nasc: { col: 'DATA_NASC', tipo: 'data', rotulo: 'Data de nascimento' },
	funcao: { col: 'FUNCAO', max: 100, rotulo: 'Função' },
	telefone: { col: 'TELEFONE', max: 15, rotulo: 'Telefone' },
	celular: { col: 'CELULAR', max: 15, rotulo: 'Celular' },
	email: { col: 'EMAIL', max: 50, rotulo: 'E-mail' },
	cep: { col: 'CEP', max: 9, rotulo: 'CEP' },
	endereco: { col: 'ENDERECO', max: 100, rotulo: 'Logradouro' },
	numero: { col: 'NUMERO', max: 10, rotulo: 'Número' },
	complemento: { col: 'COMPLEMENTO', max: 100, rotulo: 'Complemento' },
	bairro: { col: 'BAIRRO', max: 100, rotulo: 'Bairro' },
	cidade: { col: 'CIDADE', max: 50, rotulo: 'Cidade' },
	estado: { col: 'ESTADO', max: 2, rotulo: 'UF' },
	cod_cidade_ibge: { col: 'COD_CIDADE_IBGE', tipo: 'int', rotulo: 'Código IBGE da cidade' },
	cod_pais_ibge: { col: 'COD_PAIS_IBGE', max: 4, rotulo: 'País' },
	idioma_sistema: { col: 'IDIOMA_SISTEMA', tipo: 'lista', opcoes: ['PORTUGUES_BRASIL', 'ESPANHOL_CASTELHANO'], rotulo: 'Idioma do sistema' },
	data_ativacao: { col: 'DATA_ATIVACAO', tipo: 'data', ativacao: true, rotulo: 'Data de ativação' },
	observacoes: { col: 'OBSERVACOES', tipo: 'texto_longo', rotulo: 'Observações' },

	ativo: { col: 'ATIVO', tipo: 'sn', rotulo: 'Ativo' },
	comissionado: { col: 'COMISSIONADO', tipo: 'sn', rotulo: 'Comissionado' },
	mobile: { col: 'MOBILE', tipo: 'sn', rotulo: 'Usa o aplicativo (móbile)' },
	acesso: { col: 'ACESSO', tipo: 'sn', supervisor: true, rotulo: 'Acesso ao sistema' },
	// Usuário de integração da API (script_token_api_usuario.sql): só leitura aqui; marcado em Parâmetros > Parâmetros da API
	integracao: { col: 'INTEGRACAO', tipo: 'sn', leitura: true, opcional: true, rotulo: 'Usuário de integração' },
	supervisor: { col: 'SUPERVISOR', tipo: 'sn', supervisor: true, rotulo: 'Supervisor' },
	bloqueado: { col: 'BLOQUEADO', tipo: 'sn', supervisor: true, rotulo: 'Bloqueado' },
	gerar_pagamento: { col: 'GERAR_PAGAMENTO', tipo: 'sn', supervisor: true, rotulo: 'Gerar crédito em conta' },
	grupo_usuario_id: { col: 'GRUPO_USUARIO_ID', tipo: 'vinculo', nulo: true, supervisor: true, rotulo: 'Grupo de usuário (permissões)' },
	gerar_ranque_vendas: { col: 'GERAR_RANQUE_VENDAS', tipo: 'sn', rotulo: 'Exibir no ranqueamento de vendas' },
	avisar_vencimento_ultimo_contato: { col: 'AVISAR_VENCIMENTO_ULTIMO_CONTATO', tipo: 'sn', rotulo: 'Verificar último contato com o cliente' },
	avisar_solicitacao_ultimo_custo: { col: 'AVISAR_SOLICITACAO_ULTIMO_CUSTO', tipo: 'sn', rotulo: 'Verificar solicitação de último custo' },
	atualizar_clientes_vendedor_aut: { col: 'ATUALIZAR_CLIENTES_VENDEDOR_AUT', tipo: 'sn', rotulo: 'Atualizar clientes deste vendedor automaticamente' },
	avisar_vencimento_ferias: { col: 'AVISAR_VENCIMENTO_FERIAS', tipo: 'sn', rotulo: 'Receber alerta de vencimento de férias' },
	avisar_vencimento_recebimento: { col: 'AVISAR_VENCIMENTO_RECEBIMENTO', tipo: 'sn', rotulo: 'Receber alerta de títulos a receber vencidos' },
	avisar_cotacao_faturamento: { col: 'AVISAR_COTACAO_FATURAMENTO', tipo: 'sn', rotulo: 'Receber alerta de cotação de faturamento' },
	// Aviso no sino quando um orçamento/OS tem a aprovação solicitada (pedido_venda_aprovacao.js; desktop: ckbAlertaPedidoAguardandoAprovacao)
	avisar_solicitacao_aprovacao: { col: 'AVISAR_SOLICITACAO_APROVACAO', tipo: 'sn', rotulo: 'Receber alertas de pedidos aguardando aprovação' },

	centro_custo: { col: 'DEPART', tipo: 'vinculo', rotulo: 'Centro de custo' },
	setor: { col: 'SETOR', tipo: 'vinculo', rotulo: 'Setor no orçamento' },
	tipo_pedido: { col: 'TIPO_PEDIDO', tipo: 'vinculo', nulo: true, rotulo: 'Tipo de pedido no orçamento' },
	departamento_id: { col: 'DEPARTAMENTO_ID', tipo: 'vinculo', nulo: true, rotulo: 'Departamento' },
	cliente_id: { col: 'CLIENTE_ID', tipo: 'vinculo', nulo: true, rotulo: 'Cliente vinculado' },
	gestor_equipe: { col: 'GESTOR_EQUIPE', tipo: 'sn', rotulo: 'Supervisor/gestor de equipe' },
	colaborador_supervisor_id: { col: 'COLABORADOR_SUPERVISOR_ID', tipo: 'vinculo', nulo: true, rotulo: 'Colaborador supervisor' },
	cod_barras: { col: 'COD_BARRAS', max: 13, rotulo: 'Código de barras' },
	// Célula de trabalho do usuário (PPCP): o apontamento por RFID usa a etapa dela. Coluna cad_vend.CELULA_TRABALHO (a mesma da impressora de etiquetas da célula)
	celula_trab_id: { col: 'CELULA_TRABALHO', tipo: 'vinculo', nulo: true, opcional: true, rotulo: 'Célula de trabalho (PPCP)' },
	// Usuário do ProJuris (aba ProJuris do desktop, CadVendedores.pas): código numérico guardado em texto; a tela só
	// envia com a integração ligada. Opcional: a coluna veio com o desktop de 05/2026
	projuris_id: { col: 'PROJURIS_ID', tipo: 'projuris', opcional: true, rotulo: projuris.ROTULO },
	// XKEYchat (aba XKEY Chat Oficial do desktop): atendente (usuário) e carteira do colaborador no XKEYchat. A fila de envios usa
	// o atendente do vendedor do título e cria o contato do cliente na carteira dele. Ids escolhidos da lista do XKEYchat
	xkeychat_atendente: { col: 'HELENA_ID', max: 64, opcional: true, rotulo: 'Atendente no MaestriaTech Chat' },
	xkeychat_carteira: { col: 'CARTEIRA_HELENA_ID', max: 64, opcional: true, rotulo: 'Carteira no MaestriaTech Chat' },

	calculo_conta_corrente_ativa: { col: 'CALCULO_CONTA_CORRENTE_ATIVA', tipo: 'sn', rotulo: 'Conta corrente ativa (calcular)' },
	limite_conta_corrente_negativo: { col: 'LIMITE_CONTA_CORRENTE_NEGATIVO', tipo: 'valor', rotulo: 'Limite de saldo negativo' },
	prazo_meses_conta_corrente: { col: 'PRAZO_MESES_CONTA_CORRENTE', tipo: 'int', rotulo: 'Prazo de visualização (meses)' },
	gravar_orcamento_saldo_negativo: { col: 'GRAVAR_ORCAMENTO_SALDO_NEGATIVO', tipo: 'sn', rotulo: 'Gravar orçamento com saldo negativo' },
	comissao_fornecedor_id: { col: 'COMISSAO_FORNECEDOR_ID', tipo: 'vinculo', rotulo: 'Fornecedor da comissão' },
	comissao_centro_custo_id: { col: 'COMISSAO_CENTRO_CUSTO_ID', tipo: 'vinculo', rotulo: 'Centro de custo da comissão' },
	comissao_plano_contas_id: { col: 'COMISSAO_PLANO_CONTAS_ID', tipo: 'vinculo', rotulo: 'Plano financeiro da comissão' },

	data_contrat: { col: 'DATA_CONTRAT', tipo: 'data', rh: true, rotulo: 'Data de contratação' },
	data_demissao: { col: 'DATA_DEMISSAO', tipo: 'data', rh: true, rotulo: 'Data de demissão' },
	num_registro: { col: 'NUM_REGISTRO', max: 20, rh: true, rotulo: 'Nº do registro' },
	ctps_num: { col: 'CTPS_NUM', max: 20, rh: true, rotulo: 'CTPS número' },
	ctps_serie: { col: 'CTPS_SERIE', max: 10, rh: true, rotulo: 'CTPS série' },
	remuneracao1: { col: 'REMUNERACAO1', tipo: 'valor', rh: true, rotulo: 'Remuneração 1' },
	remuneracao2: { col: 'REMUNERACAO2', tipo: 'valor', rh: true, rotulo: 'Remuneração 2' },
	ult_sal_valor: { col: 'ULT_SAL_VALOR', tipo: 'valor', rh: true, rotulo: 'Última alteração salarial (valor)' },
	ult_sal_data: { col: 'ULT_SAL_DATA', tipo: 'data', rh: true, rotulo: 'Última alteração salarial (data)' },
	ult_ferias_inicio: { col: 'ULT_FERIAS_INICIO', tipo: 'data', rh: true, rotulo: 'Últimas férias (início)' },
	ult_ferias_fim: { col: 'ULT_FERIAS_FIM', tipo: 'data', rh: true, rotulo: 'Últimas férias (fim)' },
	banco: { col: 'BANCO', max: 20, rh: true, rotulo: 'Banco' },
	agencia: { col: 'AGENCIA', max: 20, rh: true, rotulo: 'Agência' },
	conta_corrente: { col: 'CONTA_CORRENTE', max: 20, rh: true, rotulo: 'Conta' },
	titular: { col: 'TITULAR', max: 100, rh: true, rotulo: 'Titular' },
	chave_pix: { col: 'CHAVE_PIX', max: 500, rh: true, rotulo: 'Chave PIX' },
	numero_cnh: { col: 'NUMERO_CNH', max: 30, rh: true, rotulo: 'CNH' },
	obs_contrat: { col: 'OBS_CONTRAT', tipo: 'texto_longo', rh: true, rotulo: 'Observações de contratação' },
};

const ROTULOS = Object.fromEntries(Object.entries(CAMPOS).map(([k, c]) => [k, c.rotulo]));
const CAMPOS_RH = Object.keys(CAMPOS).filter((k) => CAMPOS[k].rh);

/** Campos opcionais (coluna criada por script) que ainda não existem no banco desta empresa. */
async function camposAusentes() {
	const tabela = `${bancoEmpresa.banco('publico')}.cad_vend`;
	const ausentes = new Set();
	for (const [k, c] of Object.entries(CAMPOS)) {
		if (c.opcional && !(await roteiro.temColuna(tabela, c.col))) ausentes.add(k);
	}
	return ausentes;
}

function expressao(campo, c) {
	if (c.tipo === 'data') return `IF(${c.col} > '1900-01-01', DATE_FORMAT(${c.col}, '%Y-%m-%d'), NULL) ${campo}`;
	if (c.tipo === 'texto_longo') return `CONVERT(${c.col} USING utf8) ${campo}`;
	return `${c.col} ${campo}`;
}

/** Lê o colaborador (sem RH quando `rh` é falso). Inclui código, cadastro, foto e o saldo da conta corrente. */
async function ler(codigo, { rh = false } = {}) {
	const ausentes = await camposAusentes();
	const lista = Object.entries(CAMPOS).filter(([k, c]) => (rh || !c.rh) && !ausentes.has(k)).map(([k, c]) => expressao(k, c));
	const [linha] = await publico.query(`SELECT CODIGO codigo, IF(DATA_CADASTRO > '1900-01-01', DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro,
		FOTO_PERFIL foto_perfil, SALDO_CONTA_CORRENTE saldo_conta_corrente, FORNECEDOR_COPIA_ID fornecedor_copia_id, PAG_INICIAL pag_inicial, PAG_UNICA pag_unica,
		${lista.join(', ')} FROM cad_vend WHERE CODIGO = :codigo`, { replacements: { codigo: Number(codigo) || 0 }, type: QueryTypes.SELECT });
	if (!linha) return null;
	for (const [k, c] of Object.entries(CAMPOS)) {
		if (c.tipo === 'valor' && linha[k] !== undefined && linha[k] !== null) linha[k] = Number(linha[k]);
		if (c.tipo === 'sn' && linha[k] !== undefined) linha[k] = String(linha[k] || 'N').trim().toUpperCase() === 'S' ? 'S' : 'N';
	}
	if (linha.saldo_conta_corrente !== null) linha.saldo_conta_corrente = Number(linha.saldo_conta_corrente);
	return linha;
}

/** Valor normalizado para gravar (o que o banco aceita, com os vazios do desktop). */
function normalizar(campo, valor) {
	const c = CAMPOS[campo];
	if (valor === undefined) return undefined;
	switch (c.tipo) {
		case 'sn': return String(valor).trim().toUpperCase() === 'S' || valor === true || valor === 1 ? 'S' : 'N';
		case 'data': return /^\d{4}-\d{2}-\d{2}/.test(String(valor || '')) ? String(valor).slice(0, 10) : '0000-00-00';
		case 'int': return Number.parseInt(valor, 10) || 0;
		case 'valor': return Number(String(valor).replace(',', '.')) || 0;
		case 'vinculo': { const n = Number.parseInt(valor, 10) || 0; return c.nulo && !n ? null : n; }
		case 'lista': return valor === null || valor === '' ? null : String(valor).trim();
		case 'texto_longo': return String(valor ?? '');
		case 'projuris': return projuris.validar(valor, 'texto').valor;
		default: return String(valor ?? '').trim().slice(0, c.max || 255);
	}
}

/** Insere (sem senha: a senha inicial vem de fora) e devolve o código. */
async function inserir(dados, extras) {
	const valores = { ...dados, ...extras };
	const ausentes = await camposAusentes();
	const colunas = Object.keys(valores).filter((k) => !ausentes.has(k));
	const nomeColuna = (k) => (CAMPOS[k] ? CAMPOS[k].col : k);
	const [id] = await publico.query(`INSERT INTO cad_vend (${colunas.map(nomeColuna).join(', ')}) VALUES (${colunas.map((k) => `:${k}`).join(', ')})`,
		{ replacements: valores, type: QueryTypes.INSERT });
	return id;
}

async function atualizar(codigo, dados) {
	const ausentes = await camposAusentes();
	const colunas = Object.keys(dados).filter((k) => !ausentes.has(k));
	if (!colunas.length) return;
	await publico.query(`UPDATE cad_vend SET ${colunas.map((k) => `${CAMPOS[k].col} = :${k}`).join(', ')} WHERE CODIGO = :__codigo`,
		{ replacements: { ...dados, __codigo: Number(codigo) } });
}

// ---------- validação ----------

const digitos = (v) => String(v || '').replace(/\D/g, '');
const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'EX', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];

function cpfValido(cpf) {
	if (cpf.length !== 11 || /^(\d)\1+$/.test(cpf)) return false;
	const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(cpf[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
	return dv(9) === Number(cpf[9]) && dv(10) === Number(cpf[10]);
}
function cnpjValido(c) {
	if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
	const dv = (n) => { const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const s = pesos.reduce((t, p, i) => t + Number(c[i]) * p, 0); const r = s % 11; return r < 2 ? 0 : 11 - r; };
	return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

/**
 * Obrigatórios do desktop (CadVendedores.pas): CPF/CNPJ válido, RG, nome, apelido, CEP, cidade, UF e telefone.
 * `r` = registro como ficará depois da gravação. Devolve a lista dos problemas.
 */
function obrigatorios(r) {
	const erros = [];
	// Usuário de integração (não é uma pessoa): só nome e apelido
	if (String(r.integracao || 'N') === 'S') {
		if (!String(r.nome || '').trim()) erros.push('Nome / razão social: informe o nome.');
		if (!String(r.apelido || '').trim()) erros.push('Apelido (usuário): informe o apelido.');
		return erros;
	}
	const doc = digitos(r.cpf);
	if (!doc) erros.push('CPF / CNPJ: informe o documento.');
	else if (!(doc.length === 11 ? cpfValido(doc) : cnpjValido(doc))) erros.push('CPF / CNPJ: documento inválido.');
	if (!String(r.rg || '').trim()) erros.push('RG / inscrição estadual: informe o documento.');
	if (!String(r.nome || '').trim()) erros.push('Nome / razão social: informe o nome.');
	if (!String(r.apelido || '').trim()) erros.push('Apelido (usuário): informe o apelido.');
	if (digitos(r.cep).length !== 8) erros.push('CEP: informe os 8 dígitos.');
	if (!String(r.cidade || '').trim()) erros.push('Cidade: informe a cidade.');
	if (!UFS.includes(String(r.estado || '').trim().toUpperCase())) erros.push('UF: escolha o estado.');
	const tel = digitos(r.telefone).length;
	if (tel < 10 || tel > 11) erros.push('Telefone: informe DDD e número.');
	if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email).trim())) erros.push('E-mail: endereço inválido.');
	return erros;
}

/** Apelido usado por outro colaborador (sem diferenciar maiúsculas). */
async function apelidoEmUso(apelido, codigo) {
	const [outro] = await publico.query(`SELECT CODIGO codigo, NOME nome FROM cad_vend WHERE LOWER(TRIM(APELIDO)) = LOWER(TRIM(:apelido)) AND CODIGO <> :codigo LIMIT 1`,
		{ replacements: { apelido: String(apelido || ''), codigo: Number(codigo) || 0 }, type: QueryTypes.SELECT });
	return outro || null;
}

async function documentoEmUso(cpf, codigo) {
	const doc = digitos(cpf);
	if (!doc || /^0+$/.test(doc)) return null;
	const [outro] = await publico.query(`SELECT CODIGO codigo, NOME nome FROM cad_vend
		WHERE REPLACE(REPLACE(REPLACE(CPF, '.', ''), '/', ''), '-', '') = :doc AND CODIGO <> :codigo LIMIT 1`,
	{ replacements: { doc, codigo: Number(codigo) || 0 }, type: QueryTypes.SELECT });
	return outro || null;
}

// Vínculos conferidos ao gravar (o desktop grava 0 para "sem vínculo"; só os informados são conferidos)
const VINCULOS = () => {
	const P = bancoEmpresa.banco('principal');
	const F = bancoEmpresa.banco('financeiro');
	return {
		centro_custo: `SELECT COUNT(*) qtd FROM ${P}.centro_custo WHERE CODIGO = :v`,
		comissao_centro_custo_id: `SELECT COUNT(*) qtd FROM ${P}.centro_custo WHERE CODIGO = :v`,
		setor: `SELECT COUNT(*) qtd FROM ${P}.setores WHERE CODIGO = :v`,
		tipo_pedido: 'SELECT COUNT(*) qtd FROM tipos_pedidos WHERE CODIGO = :v',
		departamento_id: `SELECT COUNT(*) qtd FROM ${P}.departamento WHERE ID = :v`,
		grupo_usuario_id: `SELECT COUNT(*) qtd FROM ${P}.grupo_usuario WHERE ID = :v`,
		cliente_id: 'SELECT COUNT(*) qtd FROM cad_clie WHERE CODIGO = :v',
		comissao_fornecedor_id: 'SELECT COUNT(*) qtd FROM cad_forn WHERE CODIGO = :v',
		comissao_plano_contas_id: `SELECT COUNT(*) qtd FROM ${P}.plano_financeiro WHERE CODIGO = :v`,
		colaborador_supervisor_id: 'SELECT COUNT(*) qtd FROM cad_vend WHERE CODIGO = :v',
		celula_trab_id: `SELECT COUNT(*) qtd FROM ${bancoEmpresa.banco('producao')}.celulas_trab WHERE CODIGO = :v`,
		_financeiro: F,
	};
};

async function vinculosInvalidos(dados) {
	const erros = [];
	const consultas = VINCULOS();
	for (const [campo, sql] of Object.entries(consultas)) {
		if (campo.startsWith('_') || !dados[campo]) continue;
		const [l] = await publico.query(sql, { replacements: { v: dados[campo] }, type: QueryTypes.SELECT });
		if (!Number(l && l.qtd)) erros.push(`${CAMPOS[campo].rotulo}: o código ${dados[campo]} não existe.`);
	}
	return erros;
}

module.exports = {
	CAMPOS, ROTULOS, CAMPOS_RH, ler, normalizar, inserir, atualizar, obrigatorios, apelidoEmUso, documentoEmUso, vinculosInvalidos, digitos,
};
