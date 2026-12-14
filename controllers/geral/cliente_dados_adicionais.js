const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Dados adicionais do cadastro de clientes (cad_clie) que antes só o SAX desktop gravava (CADCLIENTES.pas):
 * condições comerciais, padrões (transação, empresa, fornecedor, plano financeiro, representante legal), CRM,
 * observações, dados pessoais (trabalho, pais, cônjuge), referências comerciais/pessoais/bancárias, restrições
 * externas (Serasa), produção (gestão de fotos) e e-commerce.
 *
 * Os campos entram no CAMPOS de cliente_cadastro.js (validação, rótulos do log e paraLog), mas ficam FORA do model
 * (models/geral/cliente.js): a listagem de clientes devolve todas as colunas do model e não precisa destas.
 * Leitura e gravação por SQL próprio (ler / gravar), com os blobs em latin1, como o desktop grava.
 *
 * Só os campos que vêm no corpo são gravados (produção e e-commerce só chegam quando a tela os mostra).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });

// Listas (valores do desktop)
const POTENCIAIS = { '': 'Não informado', 0: '0%', 20: '20%', 40: '40%', 60: '60%', 80: '80%', 100: '100%' };
// Tipo de assinante da NF de comunicação/telecomunicação (modelos 21 e 22), cmbTipoAssinante do desktop
const ASSINANTES = {
	CO: 'Comercial', IN: 'Industrial', RE: 'Residencial/pessoa física', RU: 'Produtor rural', OP: 'Órgão da administração pública estadual',
	PS: 'Prestador de serviço de telecomunicação', MD: 'Missões diplomáticas, repartições consulares', IG: 'Igrejas e templos de qualquer natureza',
	OU: 'Outros não especificados anteriormente',
};
const SEXOS = { '': 'Não informado', M: 'Masculino', F: 'Feminino' };
const ESTADOS_CIVIS = { S: 'Solteiro(a)', C: 'Casado(a)', D: 'Divorciado(a)', V: 'Viúvo(a)', O: 'Outros' };
const RESIDENCIAS = { '': 'Não informada', P: 'Própria', A: 'Alugada', O: 'Outros' };
const REGIMES_BENS = { P: 'Comunhão parcial de bens', U: 'Comunhão universal de bens', S: 'Separação total de bens', A: 'Participação final nos aquestos' };
// Referências comerciais: o desktop grava a posição da lista
const FORMAS_PGTO = { 0: 'Carteira', 1: 'Cheque', 2: 'Duplicata' };
const PONTUALIDADES = { 0: 'Pontual', 1: 'De 1 a 3 dias de atraso', 2: 'De 4 a 5 dias de atraso', 3: '6 ou mais dias de atraso' };
const TIPOS_UPLOAD = { RST: 'Pelo sistema (API)', FTP: 'Por FTP' };
// Reforma tributária: opção do optante do Simples para o IBS/CBS (vale com regime S ou SE)
const { OPCOES: OPCOES_SIMPLES_IBSCBS } = require('../../utils/opcao_simples_ibscbs');

const MOEDA = { tipo: 'moeda', min: 0, max: 99999999.99 };
const QTDE = { tipo: 'inteiro', min: 0, max: 2147483647 };
const texto = (max, rotulo, extra = {}) => ({ tipo: 'texto', max, rotulo, ...extra });

// Vínculos (0 ou NULL = sem vínculo, como o desktop; sem chave estrangeira)
const existe = {
	transacao: () => `SELECT 1 FROM ${P()}_principal.transacoes WHERE ID = :v`,
	empresa: () => `SELECT 1 FROM ${P()}_principal.empresas WHERE FILIAL = :v`,
	fornecedor: () => 'SELECT 1 FROM cad_forn WHERE CODIGO = :v',
	plano: () => `SELECT 1 FROM ${P()}_principal.plano_financeiro WHERE CODIGO = :v`,
	cliente: () => 'SELECT 1 FROM cad_clie WHERE CODIGO = :v',
	midia: () => `SELECT 1 FROM ${P()}_principal.crm_midias WHERE id = :v`,
	campanha: () => `SELECT 1 FROM ${P()}_principal.crm_campanhas WHERE id = :v`,
	evento: () => `SELECT 1 FROM ${P()}_principal.crm_eventos WHERE id = :v`,
};

// Nome de cada vínculo para o log de alterações ("Nome (código)" em vez de só o código)
const NOMES_VINCULO = {
	transportadora_id: () => "SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) n FROM cad_forn WHERE CODIGO = :v",
	transacao_padrao_id: () => `SELECT CONCAT(TRIM(NOME), ' (empresa ', FILIAL, ')') n FROM ${P()}_principal.transacoes WHERE ID = :v`,
	empresa_padrao_id: () => `SELECT COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) n FROM ${P()}_principal.empresas WHERE FILIAL = :v`,
	fornecedor_padrao_id: () => "SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) n FROM cad_forn WHERE CODIGO = :v",
	lig_id_plano_financeiro: () => `SELECT TRIM(NOME) n FROM ${P()}_principal.plano_financeiro WHERE CODIGO = :v`,
	representante_id: () => 'SELECT TRIM(NOME) n FROM cad_clie WHERE CODIGO = :v',
	midia_crm_id: () => `SELECT TRIM(descricao) n FROM ${P()}_principal.crm_midias WHERE id = :v`,
	campanha_crm_id: () => `SELECT TRIM(descricao) n FROM ${P()}_principal.crm_campanhas WHERE id = :v`,
	evento_crm_id: () => `SELECT TRIM(descricao) n FROM ${P()}_principal.crm_eventos WHERE id = :v`,
};

/** Troca, nos dados do log (paraLog), o código dos vínculos por "Nome (código)"; vínculo órfão fica só com o código. */
async function nomesNoLog(dados) {
	await Promise.all(Object.entries(NOMES_VINCULO).map(async ([campo, sql]) => {
		const v = Number(dados[campo]) || 0;
		if (!v) return;
		const [l] = await consultar(sql(), { v }).catch(() => []);
		if (l && l.n) dados[campo] = `${l.n} (${v})`;
	}));
	return dados;
}

const CAMPOS = {
	// Condições comerciais
	perc_desc: { tipo: 'decimal', min: 0, max: 100, rotulo: '% de desconto' },
	perc_acresc: { tipo: 'decimal', min: 0, max: 999.99, rotulo: '% de acréscimo' },
	perc_desc_adicional_financeiro: { tipo: 'decimal', min: 0, max: 100, rotulo: '% de desconto (adicional financeiro)' },
	potencial_compra: { tipo: 'lista', valores: POTENCIAIS, nulo: true, rotulo: 'Potencial de compra' },
	val_fator: { tipo: 'decimal', min: 0, max: 99999999.99, rotulo: 'Fator' },
	exigir_contato: { tipo: 'sn', rotulo: 'Exigir contato nos contratos, OS e orçamentos' },
	cobrar_acresc: { tipo: 'sn', rotulo: 'Usar o acréscimo do tipo de recebimento' },
	exigir_cliente_financeiro: { tipo: 'sn', rotulo: 'Exigir cliente financeiro nas vendas' },
	// Padrões
	transacao_padrao_id: { tipo: 'vinculo', existe: existe.transacao, nulo: true, rotulo: 'Transação padrão' },
	empresa_padrao_id: { tipo: 'vinculo', existe: existe.empresa, nulo: true, rotulo: 'Empresa padrão' },
	fornecedor_padrao_id: { tipo: 'vinculo', existe: existe.fornecedor, nulo: true, rotulo: 'Fornecedor padrão' },
	lig_id_plano_financeiro: { tipo: 'vinculo', existe: existe.plano, rotulo: 'Plano financeiro padrão' },
	representante_id: { tipo: 'vinculo', existe: existe.cliente, rotulo: 'Representante legal' },
	// Contato e CRM
	tollfree: texto(15, 'Toll free (0800)'),
	email_aprovar_nf_nfs: texto(100, 'E-mail para aprovar NF/NFS', { email: true }),
	data_recad: { tipo: 'data', rotulo: 'Data de recadastro' },
	// Ver com a 482.07 e alterar com a 482.08 (Gestão Vendas > Contatos efetuados), como CADCLIENTES.pas
	data_ult_contato: { tipo: 'data', rotulo: 'Data do último contato' },
	midia_crm_id: { tipo: 'vinculo', existe: existe.midia, rotulo: 'Mídia (CRM)' },
	campanha_crm_id: { tipo: 'vinculo', existe: existe.campanha, rotulo: 'Campanha (CRM)' },
	evento_crm_id: { tipo: 'vinculo', existe: existe.evento, rotulo: 'Evento (CRM)' },
	tipo_assinante: { tipo: 'lista', valores: ASSINANTES, rotulo: 'Tipo de assinante (NF de comunicação)' },
	// Observações
	observacoes: { tipo: 'blob', max: 65535, rotulo: 'Observações' },
	descricao_adicional: texto(200, 'Descrição adicional'),
	data_falecimento: { tipo: 'data', rotulo: 'Data de falecimento' },
	// Dados pessoais (pessoa física)
	sexo: { tipo: 'lista', valores: SEXOS, rotulo: 'Sexo' },
	estado_civil: { tipo: 'lista', valores: ESTADOS_CIVIS, rotulo: 'Estado civil' },
	residencia: { tipo: 'lista', valores: RESIDENCIAS, rotulo: 'Residência' },
	local_trabalho: texto(50, 'Local de trabalho'),
	cargo: texto(20, 'Cargo'),
	salario: { ...MOEDA, rotulo: 'Salário' },
	tempo_servico: texto(20, 'Tempo de serviço'),
	ramal: texto(10, 'Ramal'),
	pai: texto(50, 'Nome do pai'),
	mae: texto(50, 'Nome da mãe'),
	conjuge: texto(50, 'Cônjuge'),
	cpf_conjuge: texto(20, 'CPF do cônjuge'),
	rg_conjuge: texto(20, 'RG do cônjuge'),
	data_nasc_conjuge: { tipo: 'data', rotulo: 'Nascimento do cônjuge' },
	local_trabalho_conjuge: texto(50, 'Local de trabalho do cônjuge'),
	data_contratacao_conjuge: { tipo: 'data', rotulo: 'Admissão do cônjuge' },
	cargo_conjuge: texto(40, 'Cargo do cônjuge'),
	salario_conjuge: { ...MOEDA, rotulo: 'Salário do cônjuge' },
	telefone_com_conjuge: texto(15, 'Telefone comercial do cônjuge'),
	telefone_fax_conjuge: texto(15, 'Fax do cônjuge'),
	regime_bens_conjuge: { tipo: 'lista', valores: REGIMES_BENS, rotulo: 'Regime de bens' },
	obs_pessoal: { tipo: 'blob', max: 65535, rotulo: 'Observações pessoais' },
	// Restrições externas (Serasa)
	historico: texto(3000, 'Histórico (Serasa)'),
	serasa_atualizado: { tipo: 'data', rotulo: 'Serasa atualizado em' },
	monitorado_ate: { tipo: 'data', futuro: true, rotulo: 'Monitorado até' },
	cheq_devol_empresa: { ...MOEDA, rotulo: 'Cheques devolvidos na empresa (valor)' },
	qtde_cheq_devol_empresa: { ...QTDE, rotulo: 'Cheques devolvidos na empresa (quantidade)' },
	cheq_devol_outros: { ...MOEDA, rotulo: 'Cheques devolvidos em outros (valor)' },
	qtde_cheq_devol_outros: { ...QTDE, rotulo: 'Cheques devolvidos em outros (quantidade)' },
	protestos_empresa: { ...MOEDA, rotulo: 'Protestos na empresa (valor)' },
	qtde_protestos_empresa: { ...QTDE, rotulo: 'Protestos na empresa (quantidade)' },
	protestos_outros: { ...MOEDA, rotulo: 'Protestos em outros (valor)' },
	qtde_protestos_outros: { ...QTDE, rotulo: 'Protestos em outros (quantidade)' },
	titulos_empresa: { ...MOEDA, rotulo: 'Títulos em atraso na empresa (valor)' },
	qtde_titulos_empresa: { ...QTDE, rotulo: 'Títulos em atraso na empresa (quantidade)' },
	titulos_outros: { ...MOEDA, rotulo: 'Títulos em atraso em outros (valor)' },
	qtde_titulos_outros: { ...QTDE, rotulo: 'Títulos em atraso em outros (quantidade)' },
	emprest: { ...MOEDA, rotulo: 'Empréstimos (valor)' },
	qtde_emprest: { ...QTDE, rotulo: 'Empréstimos (quantidade)' },
	banco_emprest: texto(100, 'Banco do empréstimo'),
	maior_acumulo: { ...MOEDA, rotulo: 'Maior acúmulo' },
	dt_maior_acumulo: { tipo: 'data', rotulo: 'Data do maior acúmulo' },
	perc_pontual: { tipo: 'decimal', min: 0, max: 100, rotulo: '% de pontualidade' },
	qtde_pontual: { ...QTDE, rotulo: 'Pagamentos pontuais (quantidade)' },
	obs_bancaria: { tipo: 'blob', max: 65535, rotulo: 'Observações das referências bancárias' },
	// Produção (gestão de fotos): só vem do corpo quando a tela mostra a seção
	utiliza_gestao_fotos: { tipo: 'sn', rotulo: 'Utiliza gestão de fotos' },
	utiliza_distribuicao_automatica: { tipo: 'sn', rotulo: 'Distribuição automática' },
	tipo_upload: { tipo: 'lista', valores: TIPOS_UPLOAD, rotulo: 'Envio dos arquivos' },
	renomeia_arquivos: { tipo: 'sn', rotulo: 'Renomeia arquivos (padroniza nomes)' },
	correcao_automatica: { tipo: 'sn', rotulo: 'Correção automática' },
	// E-commerce: só vem do corpo com integração de loja virtual ativa
	exibir_preco_api_ecommerce: { tipo: 'sn', rotulo: 'Exibir preço no e-commerce' },
	// Reforma tributária (scripts_banco/script_reforma_tributaria_cadastros.sql): sem a coluna na base, não é lido nem gravado
	opcao_simples_ibscbs: { tipo: 'lista', valores: OPCOES_SIMPLES_IBSCBS, rotulo: 'Simples: IBS/CBS', opcional: true, padrao: 'SIMPLES_DENTRO_DAS' },
};

// Endereços do trabalho (_t), dos pais (_pai_mae) e do cônjuge (_conjuge): tamanhos das colunas
const ENDERECOS = {
	t: { nome: 'do trabalho', tam: { cep: 9, endereco: 40, numero: 10, complemento: 255, bairro: 100, cidade: 50, pais: 4 }, telefone: 'telefone_t' },
	pai_mae: { nome: 'dos pais', tam: { cep: 9, endereco: 100, numero: 10, complemento: 150, bairro: 100, cidade: 50, pais: 4 }, telefone: 'telefone_pai_mae' },
	conjuge: { nome: 'do cônjuge', tam: { cep: 9, endereco: 100, numero: 10, complemento: 150, bairro: 100, cidade: 50, pais: 4 } },
};
const ROT_END = { cep: 'CEP', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', pais: 'País' };
Object.entries(ENDERECOS).forEach(([s, e]) => {
	Object.entries(e.tam).forEach(([c, max]) => { CAMPOS[`${c}_${s}`] = texto(max, `${ROT_END[c]} ${e.nome}`); });
	CAMPOS[`estado_${s}`] = { tipo: 'uf', rotulo: `UF ${e.nome}` };
	if (e.telefone) CAMPOS[e.telefone] = texto(15, `Telefone ${e.nome}`);
});

// Referências comerciais 1-3 (colunas 4-6 do desktop), pessoais 1-3 e bancárias 1-3 (colunas 7-9)
[4, 5, 6].forEach((n, i) => {
	const r = `Referência comercial ${i + 1}`;
	Object.assign(CAMPOS, {
		[`ref${n}`]: texto(50, `${r}: empresa`),
		[`contato${n}`]: texto(50, `${r}: contato`),
		[`tel${n}`]: texto(15, `${r}: telefone`),
		[`tollfree${n}`]: texto(15, `${r}: toll free`),
		[`email${n}`]: texto(50, `${r}: e-mail`, { email: true }),
		[`cliente_desde${n}`]: { tipo: 'data', rotulo: `${r}: cliente desde` },
		[`forma_pgto${n}`]: { tipo: 'lista', valores: FORMAS_PGTO, numero: true, rotulo: `${r}: forma de pagamento` },
		[`pontual${n}`]: { tipo: 'lista', valores: PONTUALIDADES, numero: true, rotulo: `${r}: pontualidade` },
		[`data_maior_compra${n}`]: { tipo: 'data', rotulo: `${r}: data da maior compra` },
		[`val_maior_compra${n}`]: { ...MOEDA, rotulo: `${r}: valor da maior compra` },
		[`data_ult_compra${n}`]: { tipo: 'data', rotulo: `${r}: data da última compra` },
		[`val_ult_compra${n}`]: { ...MOEDA, rotulo: `${r}: valor da última compra` },
		[`obs_comercial${i + 1}`]: { tipo: 'blob', max: 65535, rotulo: `${r}: observações` },
	});
});
[1, 2, 3].forEach((n) => {
	CAMPOS[`ref${n}`] = texto(50, `Referência pessoal ${n}: nome`);
	CAMPOS[`tel${n}`] = texto(15, `Referência pessoal ${n}: telefone`);
});
[7, 8, 9].forEach((n, i) => {
	const r = `Referência bancária ${i + 1}`;
	Object.assign(CAMPOS, {
		[`banco${n}`]: texto(20, `${r}: banco`), [`agencia${n}`]: texto(20, `${r}: agência`), [`conta${n}`]: texto(20, `${r}: conta`),
		[`ref${n}`]: texto(50, `${r}: gerente`), [`tel${n}`]: texto(15, `${r}: telefone`),
	});
});

// Grupos de campos que a tela só envia em certas condições
const PRODUCAO = ['utiliza_gestao_fotos', 'utiliza_distribuicao_automatica', 'tipo_upload', 'renomeia_arquivos', 'correcao_automatica'];
const ECOMMERCE = ['exibir_preco_api_ecommerce'];
const BLOBS = Object.keys(CAMPOS).filter((c) => CAMPOS[c].tipo === 'blob');
const DATAS = Object.keys(CAMPOS).filter((c) => CAMPOS[c].tipo === 'data');
const coluna = (campo) => campo.toUpperCase();
const temColuna = (...args) => require('../../services/ppcp/roteiro').temColuna(...args);

/** Campos com coluna na base da empresa (os `opcional` dependem de script que pode não ter sido aplicado). */
async function camposNaBase() {
	const lista = [];
	for (const c of Object.keys(CAMPOS)) {
		if (!CAMPOS[c].opcional || await temColuna(`${bancoEmpresa.banco('publico')}.cad_clie`, coluna(c))) lista.push(c);
	}
	return lista;
}

// Textos das tabelas do desktop são latin1: pontuação tipográfica trocada e o resto que não cabe vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-' };
const paraLatin1 = (t) => Buffer.from(String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?'), 'latin1');
const deBlob = (v) => (v === null || v === undefined ? '' : Buffer.isBuffer(v) ? v.toString('latin1') : String(v));
const dataLimpa = (v) => {
	if (v === null || v === undefined) return '';
	const t = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};

/** Ajustes depois da validação (chamado por cliente_cadastro.validarCampos): CEP e país vazios como o desktop grava. */
function ajustar(dados) {
	['cep_pai_mae', 'cep_conjuge'].forEach((c) => { if (dados[c] !== undefined && !/\d/.test(String(dados[c] || ''))) dados[c] = '00000-000'; });
	['pais_pai_mae', 'pais_conjuge'].forEach((c) => { if (dados[c] !== undefined && !dados[c]) dados[c] = '1058'; });
}

/** Tira de `dados` os campos deste módulo (fora do model) e devolve-os para gravar depois. */
function separar(dados) {
	const extras = {};
	Object.keys(CAMPOS).forEach((c) => {
		if (dados[c] === undefined) return;
		extras[c] = dados[c];
		delete dados[c];
	});
	return extras;
}

/** Grava os campos separados (blobs em latin1). */
async function gravar(codigo, extras) {
	const naBase = await camposNaBase();
	const campos = Object.keys(extras || {}).filter((c) => CAMPOS[c] && naBase.includes(c));
	if (!campos.length) return;
	const valores = { codigo: Number(helper.verificarDecodificarPk(codigo)) || 0 };
	campos.forEach((c) => { valores[c] = CAMPOS[c].tipo === 'blob' ? paraLatin1(extras[c]) : extras[c]; });
	await publico.query(`UPDATE cad_clie SET ${campos.map((c) => `\`${coluna(c)}\` = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { replacements: valores });
}

/** Valores gravados no formato da tela: blobs como texto, datas vazias como '', números como número. */
async function ler(codigo) {
	const c = Number(helper.verificarDecodificarPk(codigo)) || 0;
	const naBase = await camposNaBase();
	const cols = naBase.map((k) => `\`${coluna(k)}\` AS \`${k}\``).join(', ');
	const [l] = await consultar(`SELECT ${cols} FROM cad_clie WHERE CODIGO = :c`, { c });
	if (!l) return {};
	Object.keys(CAMPOS).forEach((k) => {
		const def = CAMPOS[k];
		if (!naBase.includes(k)) { l[k] = def.padrao; return; }
		if (def.padrao !== undefined && (l[k] === null || l[k] === undefined || l[k] === '')) { l[k] = def.padrao; return; }
		if (def.tipo === 'blob') l[k] = deBlob(l[k]);
		else if (def.tipo === 'data') l[k] = dataLimpa(l[k]);
		else if (['moeda', 'decimal', 'inteiro'].includes(def.tipo)) l[k] = Number(l[k]) || 0;
		else if (def.tipo === 'vinculo') l[k] = Number(l[k]) || 0;
		else if (l[k] === null || l[k] === undefined) l[k] = def.tipo === 'lista' && def.numero ? 0 : '';
		else if (def.tipo === 'lista' && def.numero) l[k] = Number(l[k]) || 0;
		else l[k] = String(l[k]);
	});
	return l;
}

const pode = async (req, codigo) => req.supervisor === 'S' || req.restrito || helper.verificarPermissao(codigo, req.userId);

/** Integrações de loja virtual (bloco "lojas") ligadas em alguma empresa liberada ao usuário. */
async function lojaAtiva(req) {
	try {
		const catalogo = require('../../utils/integracoes_catalogo');
		const chaves = catalogo.INTEGRACOES.filter((i) => i.bloco === 'lojas').map((i) => i.chave);
		const ligadas = await catalogo.ligadas(await filiais.permitidas(req), chaves);
		return [...ligadas.values()].some((s) => s.size > 0);
	} catch (e) {
		console.warn('Integração de loja virtual (cadastro de clientes):', e.message);
		return false;
	}
}

/**
 * Leitura para o formulário: os campos, os textos dos vínculos escolhidos por busca e os campos só de consulta
 * (data do último contato com a 482.07, último catálogo com a 479.08; código no site e no SAX Web).
 */
async function lerTela(req, codigo) {
	const c = Number(helper.verificarDecodificarPk(codigo)) || 0;
	const dados = await ler(c);
	const [extra] = await consultar(`SELECT COD_SITE cod_site, id_saxweb, DATA_ULT_CONTATO data_ult_contato, DATA_ULT_ENVIO_CATALOGO data_ult_catalogo
		FROM cad_clie WHERE CODIGO = :c`, { c });
	const nome = async (sql, v) => (Number(v) ? ((await consultar(sql, { v }))[0] || {}).n || '' : '');
	const textos = {
		fornecedor_padrao_id: await nome("SELECT CONCAT(CODIGO, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))) n FROM cad_forn WHERE CODIGO = :v", dados.fornecedor_padrao_id),
		representante_id: await nome("SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM cad_clie WHERE CODIGO = :v", dados.representante_id),
		lig_id_plano_financeiro: await nome(`SELECT CONCAT(CODIGO, ' - ', TRIM(NOME)) n FROM ${P()}_principal.plano_financeiro WHERE CODIGO = :v`, dados.lig_id_plano_financeiro),
	};
	const [verContato, verCatalogo] = await Promise.all([pode(req, '482.07'), pode(req, '479.08')]);
	const podeAlterarContato = verContato && await pode(req, '482.08');
	return {
		...dados,
		data_ult_contato: verContato ? dados.data_ult_contato : '',
		pode_alterar_ult_contato: podeAlterarContato,
		representante_id: helper.verificarCodificarPk(dados.representante_id),
		vinculos_textos: textos,
		somente_consulta: {
			cod_site: extra ? Number(extra.cod_site) || 0 : 0,
			id_saxweb: extra ? Number(extra.id_saxweb) || 0 : 0,
			data_ult_contato: verContato ? dataLimpa(extra && extra.data_ult_contato) : null,
			data_ult_catalogo: verCatalogo ? dataLimpa(extra && extra.data_ult_catalogo) : null,
			bloqueado_contato: !verContato,
			bloqueado_catalogo: !verCatalogo,
		},
	};
}

// Valor igual ao gravado (datas vazias e números comparados pelo valor)
function igual(campo, novo, atual) {
	const def = CAMPOS[campo];
	if (def.tipo === 'data') return dataLimpa(novo) === dataLimpa(atual);
	if (['moeda', 'decimal', 'inteiro', 'vinculo'].includes(def.tipo)) return Number(novo || 0) === Number(atual || 0);
	return String(novo ?? '') === String(atual ?? '');
}

const AVISO_ULT_CONTATO = 'Você não tem permissão para alterar a data do último contato de clientes.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Gestão Vendas &gt; 482 - Contatos efetuados &gt; Marcar Alterar Data Último Contato (482.08)</small>';

/**
 * Permissões e regras dos campos com dono: 001.25 (data de recadastro), 001.37 (% de desconto adicional financeiro) e
 * empresa padrão só entre as liberadas ao usuário. Devolve null ou { status, acao, funcao | message }.
 */
async function conferir(req, dados, atual) {
	if (atual && dados.data_recad !== undefined && !igual('data_recad', dados.data_recad, atual.data_recad) && !await pode(req, '001.25')) {
		return { status: 403, acao: 'alterar a data de recadastro de clientes', funcao: 'Editar Data de Recadastro (001.25)' };
	}
	// Data do último contato: sem a 482.07 o campo não aparece e não é gravado; alterar exige a 482.08
	if (dados.data_ult_contato !== undefined) {
		if (!await pode(req, '482.07')) delete dados.data_ult_contato;
		else if (!igual('data_ult_contato', dados.data_ult_contato, atual ? atual.data_ult_contato : '') && !await pode(req, '482.08')) {
			return { status: 403, message: AVISO_ULT_CONTATO };
		}
	}
	const pdf = 'perc_desc_adicional_financeiro';
	if (dados[pdf] !== undefined && !igual(pdf, dados[pdf], atual ? atual[pdf] : 0) && !await pode(req, '001.37')) {
		return { status: 403, acao: 'alterar o % de desconto adicional financeiro de clientes', funcao: '% de desconto (Adicional Financeiro) (001.37)' };
	}
	if (Number(dados.empresa_padrao_id) && !igual('empresa_padrao_id', dados.empresa_padrao_id, atual ? atual.empresa_padrao_id : 0)
		&& !await filiais.liberada(req, dados.empresa_padrao_id)) {
		return { status: 422, message: `Empresa padrão ${dados.empresa_padrao_id} não está liberada para você (Colaboradores > Liberação de filial).` };
	}
	if (atual && Number(dados.representante_id) && Number(dados.representante_id) === Number(helper.verificarDecodificarPk(atual.codigo))) {
		return { status: 422, message: 'Representante legal: escolha outro cliente (não o próprio).' };
	}
	return null;
}

/** Data de hoje (local) no formato do banco. */
function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Data de recadastro como o desktop: no cadastro novo é hoje; ao gravar o formulário inteiro sem o usuário mudar a data,
 * passa a ser hoje (quem tem a 001.25 pode informar outra).
 */
function recadastro(dados, atual, formularioInteiro) {
	if (!atual) { dados.data_recad = hoje(); return; }
	if (!formularioInteiro) return;
	if (dados.data_recad === undefined || igual('data_recad', dados.data_recad, atual.data_recad)) dados.data_recad = hoje();
}

/** Opções do formulário: transações, empresas liberadas, CRM e listas fixas (GET /cliente/parametros). */
async function opcoes(req) {
	const permitidas = await filiais.permitidas(req);
	const soLiberadas = (col) => (permitidas === null ? '' : ` AND ${col} IN (${permitidas.length ? permitidas.join(',') : '-1'})`);
	const crm = (tabela) => consultar(`SELECT id codigo, TRIM(descricao) descricao, IF(COALESCE(ativo, 1) = 0, 'N', 'S') ativo
		FROM ${P()}_principal.${tabela} WHERE TRIM(descricao) <> '' ORDER BY ativo = 'N', descricao`).catch(() => []);
	const [transacoes, empresas, midias, campanhas, eventos, integracaoLoja] = await Promise.all([
		consultar(`SELECT ID codigo, CODIGO numero, FILIAL filial, TRIM(NOME) descricao, ENT_SAI ent_sai, IF(ATIVA = 'N', 'N', 'S') ativo
			FROM ${P()}_principal.transacoes WHERE TRIM(NOME) <> ''${soLiberadas('FILIAL')} ORDER BY ATIVA = 'N', FILIAL, NOME`).catch(() => []),
		consultar(`SELECT FILIAL codigo, COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) descricao, IF(ATIVO = 'N', 'N', 'S') ativo
			FROM ${P()}_principal.empresas WHERE 1 = 1${soLiberadas('FILIAL')} ORDER BY ATIVO = 'N', FILIAL`).catch(() => []),
		crm('crm_midias'), crm('crm_campanhas'), crm('crm_eventos'),
		lojaAtiva(req),
	]);
	return {
		transacoes, empresas, midias, campanhas, eventos, integracao_loja: integracaoLoja,
		potenciais: POTENCIAIS, assinantes: ASSINANTES, sexos: SEXOS, estados_civis: ESTADOS_CIVIS, residencias: RESIDENCIAS,
		regimes_bens: REGIMES_BENS, formas_pgto: FORMAS_PGTO, pontualidades: PONTUALIDADES, tipos_upload: TIPOS_UPLOAD,
		opcoes_simples_ibscbs: OPCOES_SIMPLES_IBSCBS,
		// sem o script da reforma tributária na base, a tela não mostra o campo
		tem_opcao_simples_ibscbs: (await camposNaBase()).includes('opcao_simples_ibscbs'),
	};
}

module.exports = {
	CAMPOS, PRODUCAO, ECOMMERCE, BLOBS, DATAS, POTENCIAIS, ASSINANTES, SEXOS, ESTADOS_CIVIS,
	ajustar, separar, gravar, ler, lerTela, conferir, recadastro, hoje, opcoes, lojaAtiva, paraLatin1, deBlob, nomesNoLog,
};
