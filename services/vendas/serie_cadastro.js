const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/vendas/serie_filtros');
const tabelas = require('./serie_tabelas');

/*
 * Cadastros > Séries (SAX desktop: VENDAS/SeriesFatur.pas e CadSerie.pas): regras do cadastro, sem HTTP.
 *
 * Como o desktop:
 *   - nome (sigla de 2 letras) obrigatório e sem repetir na empresa; série obrigatória (até 3);
 *   - NF-e (55): série só com números, 0 a 889 na transmissão normal e 900 a 999 na SCAN; sempre "Gerar";
 *   - cupom fiscal (33): número da ECF sem repetir na empresa; origem própria;
 *   - série usada em faturamentos não muda de modelo, de série (nem de empresa, regra nova);
 *   - primeiro/último número fora das faixas inutilizadas e último >= primeiro;
 *   - exclusão bloqueada se usada em faturamentos, contas a receber/pagar ou clientes.
 * Diferente do desktop (correções):
 *   - o último número só é gravado quando o usuário o altera, e só se ninguém faturou nessa série desde que
 *     o formulário foi aberto (senão a numeração voltaria e poderia repetir nota); nunca abaixo de uma nota já
 *     emitida, a não ser que a série permita número repetido;
 *   - o tipo de impressão só é recalculado quando modelo, origem ou transmissão mudam (o desktop recalculava
 *     sempre e apagava a impressão definida em "Configurar impressão");
 *   - a exclusão também confere as transações e não apaga as inutilizações (registro fiscal): série com
 *     faixa inutilizada não é excluída;
 *   - modelos que o banco do cliente não aceita (62 e 66 nas versões antigas) e a opção "item da lista de
 *     tributação obrigatório" (coluna que nem todo banco tem) só valem quando o banco tem a estrutura.
 * As regras quebradas viram ErroSerie com o tipo do problema.
 */

/** Regra não atendida. tipo: 'invalido' | 'nao_encontrado' | 'em_uso' | 'conflito' | 'sem_acesso' | 'sem_estrutura'. */
class ErroSerie extends Error {
	constructor(tipo, mensagem, detalhes = {}) {
		super(mensagem);
		this.tipo = tipo;
		this.detalhes = detalhes;
	}
}

const FINANCEIRO = () => bancoEmpresa.banco('financeiro');
const PUBLICO = () => bancoEmpresa.banco('publico');
const LIMITE_NUMERO = 999999999;
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'];

// Campo da tela -> coluna de principal.series (os demais campos da tabela são da "Configurar impressão")
const COLUNAS = {
	filial: 'FILIAL', nome: 'NOME', serie: 'SERIE', mod_sintegra: 'MOD_SINTEGRA', modelo: 'MODELO',
	emissao_nfe: 'EMISSAO_NFE', gerar: 'GERAR', prim_nf: 'PRIM_NF', ult_nf: 'ULT_NF', repetir: 'REPETIR',
	num_auto: 'NUM_AUTO', origem: 'ORIGEM', num_ecf: 'NUM_ECF',
	max_vend: 'MAX_VEND', max_prod: 'MAX_PROD', max_serv: 'MAX_SERV', max_parc: 'MAX_PARC',
	serie_impr: 'SERIE_IMPR', modelo_impr: 'MODELO_IMPR',
	dados_adicionais1: 'DADOS_ADICIONAIS1', dados_adicionais2: 'DADOS_ADICIONAIS2', dados_adicionais3: 'DADOS_ADICIONAIS3',
	dados_adicionais4: 'DADOS_ADICIONAIS4', dados_adicionais5: 'DADOS_ADICIONAIS5',
	dados_adicionais_servico: 'DADOS_ADICIONAIS_SERVICO', imprimir_nota_manual: 'IMPRIMIR_NOTA_MANUAL',
	imprimir_convenio: 'IMPRIMIR_CONVENIO_93_2015', item_lista_obrigatorio: 'ITEM_LISTA_TRIBUTACAO_OBRIGATOR',
	tipo_impr: 'TIPO_IMPR', form_danfe: 'FORM_DANFE',
};
const MARCAS = ['dados_adicionais_servico', 'imprimir_nota_manual', 'imprimir_convenio', 'item_lista_obrigatorio'];
const MAXIMOS = ['max_vend', 'max_prod', 'max_serv', 'max_parc'];
const DADOS_ADICIONAIS = ['dados_adicionais1', 'dados_adicionais2', 'dados_adicionais3', 'dados_adicionais4', 'dados_adicionais5'];

// Onde a série é usada (bloqueia a exclusão); tabela que o cliente não tem é ignorada
const USOS = () => [
	{ nome: 'faturamento(s)', sql: 'SELECT COUNT(*) qtd FROM cad_nf WHERE SERIE = :codigo' },
	{ nome: 'conta(s) a receber', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO()}.ct_receb WHERE SERIE = :codigo` },
	{ nome: 'conta(s) a pagar', sql: `SELECT COUNT(*) qtd FROM ${FINANCEIRO()}.ct_pagar WHERE SERIE = :codigo` },
	{ nome: 'cliente(s)', sql: `SELECT COUNT(*) qtd FROM ${PUBLICO()}.cad_clie WHERE SERIE = :codigo` },
	{ nome: 'transação(ões)', sql: 'SELECT COUNT(*) qtd FROM transacoes WHERE :codigo IN (SERIE1, SERIE2, SERIE3, SERIE4, SERIE5)' },
	{ nome: 'faixa(s) de numeração inutilizada(s)', sql: 'SELECT COUNT(*) qtd FROM num_inut_serie WHERE SERIE = :codigo' },
];

const ORDENACOES = {
	codigo: 's.CODIGO', nome: 's.NOME', empresa: 's.FILIAL', mod_sintegra: 's.MOD_SINTEGRA', gerar: 's.GERAR',
	ult_nf: 's.ULT_NF', prim_nf: 's.PRIM_NF', impressora: filtros.IMPRESSORA,
};

const codigoReal = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;
const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const texto = (valor, tamanho) => String(valor ?? '').trim().toUpperCase().slice(0, tamanho + 1);
const sn = (valor) => (valor === true || valor === 'S' || valor === 'true' || valor === 1 || valor === '1' ? 'S' : 'N');
const inteiro = (valor) => (valor === '' || valor === null || valor === undefined ? NaN : Number(valor));

// Colunas e tabela que bancos muito antigos não têm (o cadastro exige; o desktop atualiza o banco)
const COLUNAS_EXIGIDAS = ['DADOS_ADICIONAIS_SERVICO', 'IMPRIMIR_NOTA_MANUAL', 'IMPRIMIR_CONVENIO_93_2015', 'COD_IMPRESSORA_ECF'];
const BANCO_DESATUALIZADO = 'O banco desta empresa está desatualizado para o cadastro de séries. Atualize o banco pelo MaestriaTech desktop e tente de novo.';

/**
 * Estrutura de principal.series que muda entre versões do banco (lida uma vez por empresa): modelos aceitos
 * por MOD_SINTEGRA, se há a coluna do "item da lista obrigatório" e se o banco tem o mínimo para a tela.
 */
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura() {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const [colunas, tabelaCfops] = await Promise.all([
			consultar('SHOW COLUMNS FROM series'),
			consultar("SHOW TABLES LIKE 'series_cfops_convenio_93'"),
		]);
		const campos = colunas.map((c) => c.Field);
		const modelo = colunas.find((c) => c.Field === 'MOD_SINTEGRA');
		const aceitos = modelo ? (String(modelo.Type).match(/'([^']*)'/g) || []).map((v) => v.slice(1, -1)) : [];
		cache.modelos = Object.keys(tabelas.MODELOS).sort().filter((m) => !aceitos.length || aceitos.includes(m));
		cache.itemLista = campos.includes('ITEM_LISTA_TRIBUTACAO_OBRIGATOR');
		cache.completa = tabelaCfops.length > 0 && COLUNAS_EXIGIDAS.every((c) => campos.includes(c));
		cache.pronta = true;
	}
	if (!cache.completa) throw new ErroSerie('sem_estrutura', BANCO_DESATUALIZADO);
	return cache;
}

/** Opções da tela: modelos aceitos pelo banco e as listas fixas. */
async function opcoesDaTela() {
	const { modelos, itemLista } = await estrutura();
	return {
		modelos: modelos.map((valor) => ({ valor, texto: tabelas.MODELOS[valor], modelo_editavel: tabelas.MODELO_EDITAVEL.includes(valor) })),
		transmissoes: tabelas.opcoes(tabelas.TRANSMISSOES),
		numeracoes: tabelas.opcoes(tabelas.NUMERACOES),
		repeticoes: tabelas.opcoes(tabelas.REPETICOES),
		origens: tabelas.opcoes(tabelas.ORIGENS),
		item_lista_disponivel: itemLista,
	};
}

/**
 * Lê e limpa o que veio da tela, aplicando as regras fixas do modelo (como o desktop trava os campos).
 * `atual`: registro gravado (alteração), para manter o "Modelo" dos documentos em que ele não é digitado.
 * Devolve os dados e os problemas que não dependem do banco.
 */
function lerDados(corpo, atual = null) {
	const problemas = [];
	const dados = {
		filial: inteiro(corpo.filial),
		nome: texto(corpo.nome, 2),
		serie: texto(corpo.serie, 3),
		mod_sintegra: String(corpo.mod_sintegra ?? '').trim(),
		modelo: texto(corpo.modelo, 2),
		emissao_nfe: inteiro(corpo.emissao_nfe ?? 1),
		gerar: sn(corpo.gerar),
		prim_nf: inteiro(corpo.prim_nf ?? 0),
		ult_nf: inteiro(corpo.ult_nf ?? 0),
		repetir: String(corpo.repetir || 'NAO').toUpperCase(),
		num_auto: String(corpo.num_auto ?? '0'),
		origem: String(corpo.origem || 'P').toUpperCase(),
		num_ecf: inteiro(corpo.num_ecf ?? 1),
		serie_impr: texto(corpo.serie_impr, 20),
		modelo_impr: String(corpo.modelo_impr ?? '').trim().slice(0, 21),
	};
	for (const campo of MAXIMOS) dados[campo] = inteiro(corpo[campo] ?? 999);
	for (const campo of DADOS_ADICIONAIS) dados[campo] = texto(corpo[campo], 300);
	for (const campo of MARCAS) dados[campo] = sn(corpo[campo]);

	if (!Number.isInteger(dados.filial) || dados.filial <= 0) problemas.push('Informe a empresa.');
	if (!dados.nome) problemas.push('Informe o nome (sigla) da série.');
	else if (dados.nome.length > 2) problemas.push('O nome deve ter até 2 caracteres.');
	if (!dados.serie) problemas.push('Informe a série.');
	else if (dados.serie.length > 3) problemas.push('A série deve ter até 3 caracteres.');

	const mod = dados.mod_sintegra;
	if (!tabelas.MODELOS[mod]) problemas.push('Escolha o modelo do documento.');
	else aplicarRegrasDoModelo(dados, atual, problemas);

	if (!tabelas.NUMERACOES[dados.num_auto]) problemas.push('Tipo de numeração inválido.');
	if (!tabelas.REPETICOES[dados.repetir]) problemas.push('Opção de número repetido inválida.');
	if (!tabelas.ORIGENS[dados.origem]) problemas.push('Origem da N.F. inválida.');
	for (const [campo, rotulo] of [['prim_nf', 'O primeiro número'], ['ult_nf', 'O último número']]) {
		if (!Number.isInteger(dados[campo]) || dados[campo] < 0 || dados[campo] > LIMITE_NUMERO) problemas.push(`${rotulo} deve ser um número inteiro de 0 a ${LIMITE_NUMERO}.`);
	}
	const ROTULOS_MAXIMO = { max_vend: 'vendedores', max_prod: 'produtos', max_serv: 'serviços', max_parc: 'parcelas' };
	for (const campo of MAXIMOS) {
		if (!Number.isInteger(dados[campo]) || dados[campo] < 1 || dados[campo] > 999) problemas.push(`O máximo de ${ROTULOS_MAXIMO[campo]} deve ser de 1 a 999.`);
	}
	DADOS_ADICIONAIS.forEach((campo, i) => {
		if (dados[campo].length > 300) problemas.push(`A linha ${i + 1} dos dados adicionais deve ter até 300 caracteres.`);
	});
	if (dados.serie_impr.length > 20) problemas.push('A série da impressora deve ter até 20 caracteres.');
	if (dados.modelo_impr.length > 20) problemas.push('O modelo da impressora deve ter até 20 caracteres.');

	const cfops = lerCfops(corpo.cfops_convenio, problemas);
	return { dados, cfops, problemas };
}

// Campos que o desktop trava conforme o modelo do documento (CadSerie.pas, cmbSintegraChange e btnGravarClick)
function aplicarRegrasDoModelo(dados, atual, problemas) {
	const mod = dados.mod_sintegra;
	if (tabelas.MODELO_EDITAVEL.includes(mod)) {
		if (!dados.modelo) problemas.push('Informe o modelo.');
		else if (dados.modelo.length > 2) problemas.push('O modelo deve ter até 2 caracteres.');
	} else {
		dados.modelo = atual && atual.mod_sintegra === mod ? atual.modelo : mod;
	}

	if (mod === '55') {
		dados.gerar = 'S';
		dados.num_ecf = 1;
		if (!tabelas.TRANSMISSOES[dados.emissao_nfe]) problemas.push('Escolha o modo de transmissão da NF-e.');
		if (!/^\d{1,3}$/.test(dados.serie)) problemas.push('Na NF-e a série deve ter só números.');
		else if (dados.emissao_nfe === 1 && Number(dados.serie) > 889) problemas.push('Para emissão de NF-e em modo Normal, a série deve estar entre 0 e 889.');
		else if (dados.emissao_nfe === 3 && Number(dados.serie) < 900) problemas.push('Para emissão de NF-e em contingência SCAN, a série deve estar entre 900 e 999.');
		return;
	}
	dados.emissao_nfe = 1;
	if (mod === '99') {
		dados.gerar = 'S';
		dados.num_ecf = 1;
	} else if (mod === '33') {
		dados.gerar = 'S';
		dados.origem = 'P';
		if (!Number.isInteger(dados.num_ecf) || dados.num_ecf < 1 || dados.num_ecf > 999) problemas.push('O número da ECF deve ser de 1 a 999.');
	} else {
		dados.num_ecf = 1;
	}
}

/** CFOPs do Convênio 93/2015: 4 dígitos, sem repetir. */
function lerCfops(valor, problemas) {
	const lista = Array.isArray(valor) ? valor : String(valor || '').split(/[,;\s]+/);
	const cfops = [...new Set(lista.map((c) => String(c ?? '').replace(/\D/g, '')).filter(Boolean))];
	const invalidos = cfops.filter((c) => !/^\d{4}$/.test(c));
	if (invalidos.length) problemas.push(`CFOP inválido no Convênio 93/2015: ${invalidos.join(', ')} (use 4 dígitos).`);
	if (cfops.length > 200) problemas.push('Informe no máximo 200 CFOPs no Convênio 93/2015.');
	return cfops.filter((c) => /^\d{4}$/.test(c));
}

/** Número dentro de uma faixa inutilizada da série (no ambiente de NF-e da empresa). */
async function faixaInutilizada(codigo, filial, numero) {
	const [faixa] = await consultar(`SELECT NUM_INICIO inicio, NUM_FIM fim FROM num_inut_serie
		WHERE SERIE = :codigo AND AMBIENTE_NFE = (SELECT p.AMBIENTE FROM param_nfe p WHERE p.FILIAL = :filial)
		AND :numero BETWEEN NUM_INICIO AND NUM_FIM LIMIT 1`, { codigo, filial, numero });
	return faixa || null;
}

/**
 * Problemas que dependem do banco. `numeracao`: { mudouPrim, mudouUlt } na alteração.
 * `filialLiberada(filial)`: o usuário pode cadastrar nessa empresa.
 */
async function problemasNoBanco(dados, atual, { filialLiberada }) {
	const problemas = [];
	const codigo = atual ? codigoReal(atual.codigo) : 0;
	const { modelos, itemLista } = await estrutura();

	if (Number.isInteger(dados.filial) && dados.filial > 0) {
		const [empresa] = await consultar('SELECT FILIAL filial FROM empresas WHERE FILIAL = :filial', { filial: dados.filial });
		if (!empresa) problemas.push(`Empresa ${dados.filial} não encontrada.`);
		else if (!(await filialLiberada(dados.filial))) problemas.push(`Você não tem acesso à empresa ${dados.filial}.`);
	}
	if (tabelas.MODELOS[dados.mod_sintegra] && !modelos.includes(dados.mod_sintegra)) {
		problemas.push(`O banco desta empresa não aceita o modelo ${dados.mod_sintegra}. Atualize o banco pelo MaestriaTech desktop.`);
	}
	if (!itemLista) dados.item_lista_obrigatorio = null;

	if (dados.nome && dados.filial > 0) {
		const [repetida] = await consultar('SELECT CODIGO codigo FROM series WHERE NOME = :nome AND FILIAL = :filial AND CODIGO <> :codigo LIMIT 1',
			{ nome: dados.nome, filial: dados.filial, codigo });
		if (repetida) problemas.push(`Já existe a série "${dados.nome}" nesta empresa (código ${helper.verificarCodificarPk(repetida.codigo)}).`);
	}
	if (dados.mod_sintegra === '33' && dados.filial > 0) {
		const [ecf] = await consultar("SELECT CODIGO codigo FROM series WHERE NUM_ECF = :ecf AND MOD_SINTEGRA = '33' AND FILIAL = :filial AND CODIGO <> :codigo LIMIT 1",
			{ ecf: dados.num_ecf, filial: dados.filial, codigo });
		if (ecf) problemas.push(`A ECF ${dados.num_ecf} já está na série código ${helper.verificarCodificarPk(ecf.codigo)}.`);
	}
	if (!atual) return problemas;

	// Série com faturamentos: modelo, série e empresa ficam como estão
	const mudouDocumento = dados.mod_sintegra !== atual.mod_sintegra || dados.serie !== atual.serie || dados.filial !== atual.filial;
	if (mudouDocumento && atual.usada_em_faturamento) {
		problemas.push('Não é possível alterar a empresa, o modelo ou a série de uma série já utilizada em faturamentos.');
	}
	return problemas;
}

/** Regras do primeiro/último número na alteração (só do que mudou). */
async function problemasDeNumeracao(dados, atual, { mudouPrim, mudouUlt }) {
	const problemas = [];
	if (!mudouPrim && !mudouUlt) return problemas;
	const codigo = codigoReal(atual.codigo);
	const ultima = mudouUlt ? dados.ult_nf : atual.ult_nf;
	if (ultima < dados.prim_nf) problemas.push('O último número deve ser maior ou igual ao primeiro.');

	for (const [mudou, numero, rotulo] of [[mudouPrim, dados.prim_nf, 'primeiro'], [mudouUlt, dados.ult_nf, 'último']]) {
		if (!mudou) continue;
		const faixa = await faixaInutilizada(codigo, dados.filial, numero).catch((erro) => {
			if (TABELA_AUSENTE.includes(codigoDoErro(erro))) return null;
			throw erro;
		});
		if (faixa) problemas.push(`O ${rotulo} número (${numero}) está na faixa inutilizada ${faixa.inicio} a ${faixa.fim}.`);
	}

	// Voltar a numeração abaixo de uma nota já emitida repetiria números (salvo série que permite repetir)
	if (mudouUlt && dados.ult_nf < atual.ult_nf && dados.repetir !== 'SIM') {
		const [acima] = await consultar('SELECT NUMERO_NF numero FROM cad_nf WHERE SERIE = :codigo AND NUMERO_NF > :numero LIMIT 1', { codigo, numero: dados.ult_nf });
		if (acima) problemas.push(`Já existe faturamento com número acima de ${dados.ult_nf} nesta série (ex.: nº ${acima.numero}). Para voltar a numeração, a série precisa permitir número repetido.`);
	}
	return problemas;
}

/** Registro completo no formato da tela e do log. */
async function ler(codigo, transaction) {
	const { itemLista } = await estrutura();
	const extra = itemLista ? ", IFNULL(s.ITEM_LISTA_TRIBUTACAO_OBRIGATOR, 'N') item_lista_obrigatorio" : '';
	const [linha] = await consultar(`SELECT s.CODIGO codigo, s.FILIAL filial, ${filtros.EMPRESA} empresa, TRIM(s.NOME) nome, TRIM(s.SERIE) serie,
		s.MOD_SINTEGRA mod_sintegra, TRIM(s.MODELO) modelo, s.EMISSAO_NFE emissao_nfe, s.GERAR gerar, s.PRIM_NF prim_nf, s.ULT_NF ult_nf,
		IFNULL(s.REPETIR, 'NAO') repetir, s.NUM_AUTO num_auto, s.ORIGEM origem, s.NUM_ECF num_ecf,
		s.MAX_VEND max_vend, s.MAX_PROD max_prod, s.MAX_SERV max_serv, s.MAX_PARC max_parc,
		IFNULL(s.SERIE_IMPR, '') serie_impr, IFNULL(s.MODELO_IMPR, '') modelo_impr,
		s.DADOS_ADICIONAIS1 dados_adicionais1, s.DADOS_ADICIONAIS2 dados_adicionais2, s.DADOS_ADICIONAIS3 dados_adicionais3,
		s.DADOS_ADICIONAIS4 dados_adicionais4, s.DADOS_ADICIONAIS5 dados_adicionais5,
		s.DADOS_ADICIONAIS_SERVICO dados_adicionais_servico, IFNULL(s.IMPRIMIR_NOTA_MANUAL, 'N') imprimir_nota_manual,
		IFNULL(s.IMPRIMIR_CONVENIO_93_2015, 'N') imprimir_convenio${extra},
		s.TIPO_IMPR tipo_impr, s.FORM_DANFE form_danfe, ${filtros.IMPRESSORA} impressora,
		EXISTS(SELECT 1 FROM cad_nf n WHERE n.SERIE = s.CODIGO LIMIT 1) usada_em_faturamento
		FROM series s LEFT JOIN empresas e ON e.FILIAL = s.FILIAL WHERE s.CODIGO = :codigo`, { codigo }, transaction);
	if (!linha) return null;
	const cfops = await consultar('SELECT CFOP cfop FROM series_cfops_convenio_93 WHERE SERIE_ID = :codigo ORDER BY ID', { codigo }, transaction)
		.catch((erro) => { if (TABELA_AUSENTE.includes(codigoDoErro(erro))) return []; throw erro; });
	return {
		...linha,
		codigo: helper.verificarCodificarPk(linha.codigo),
		emissao_nfe: Number(linha.emissao_nfe),
		num_auto: String(linha.num_auto),
		usada_em_faturamento: Number(linha.usada_em_faturamento) === 1,
		modelo_nome: tabelas.MODELOS[linha.mod_sintegra] || '',
		cfops_convenio: cfops.map((c) => String(c.cfop).trim()).filter(Boolean),
	};
}

async function lerOuFalhar(codigo, filialLiberada) {
	const serie = await ler(codigo);
	if (!serie) throw new ErroSerie('nao_encontrado', `Série ${codigo} não encontrada.`);
	if (filialLiberada && !(await filialLiberada(serie.filial))) throw new ErroSerie('sem_acesso', `Você não tem acesso à empresa ${serie.filial}.`);
	return serie;
}

/**
 * Listagem: empresa, busca (palavras no código, nome, série, modelo, empresa ou impressão), filtro avançado,
 * colunas escolhidas, ordem e página. `condicaoFiliais`: trecho SQL das empresas que o usuário pode ver.
 */
async function listar(q, { permitido, condicaoFiliais = '' }) {
	await estrutura();
	const condicoes = ['s.CODIGO <> 0'];
	const repl = {};
	if (Number(q.filial) > 0) {
		condicoes.push('s.FILIAL = :filial');
		repl.filial = Number(q.filial);
	}
	const palavras = String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	palavras.forEach((palavra, i) => {
		const campos = ['s.NOME', 's.SERIE', 's.MOD_SINTEGRA', 's.MODELO', filtros.EMPRESA, filtros.IMPRESSORA];
		const porCodigo = /^\d+$/.test(palavra) ? ` OR s.CODIGO = :codigo${i}` : '';
		condicoes.push(`(${campos.map((c) => `${c} LIKE :texto${i}`).join(' OR ')}${porCodigo})`);
		repl[`texto${i}`] = `%${palavra}%`;
		if (porCodigo) repl[`codigo${i}`] = codigoReal(palavra);
	});
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) condicoes.push(sqlComValores(compilado, (v) => principal.escape(v)));
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroSerie('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	const where = `WHERE ${condicoes.join(' AND ')}${condicaoFiliais}`;
	const de = 'FROM series s LEFT JOIN empresas e ON e.FILIAL = s.FILIAL';
	const contar = async () => Number((await consultar(`SELECT COUNT(*) total ${de} ${where}`, repl))[0].total);
	if (q.somente_total === '1') return { total: await contar() };

	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const select = `SELECT s.CODIGO codigo, s.FILIAL filial, ${filtros.EMPRESA} empresa, TRIM(s.NOME) nome, TRIM(s.SERIE) serie,
		s.MOD_SINTEGRA mod_sintegra, TRIM(s.MODELO) modelo, s.GERAR gerar, s.PRIM_NF prim_nf, s.ULT_NF ult_nf,
		${filtros.IMPRESSORA} impressora${colunasGrid.selectExtra(catalogo, extras)}`;
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? ` LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : '';
	const [total, linhas] = await Promise.all([contar(), consultar(`${select} ${de} ${where} ORDER BY ${ordenacao(q.ordem, extras)}${pagina}`, repl)]);
	const data = linhas.map((l) => ({ ...l, codigo: helper.verificarCodificarPk(l.codigo), modelo_nome: tabelas.MODELOS[l.mod_sintegra] || '' }));
	return { total, data };
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, s.FILIAL, s.NOME`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, s.FILIAL, s.NOME`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 's.FILIAL ASC, s.NOME ASC';
}

// Colunas e valores para gravar (o "item da lista" só quando o banco tem a coluna)
function paraGravar(dados) {
	return Object.entries(dados).filter(([campo, valor]) => COLUNAS[campo] && valor !== null && valor !== undefined)
		.map(([campo, valor]) => [COLUNAS[campo], valor]);
}

async function gravarCfops(codigo, cfops, transaction) {
	await executar('DELETE FROM series_cfops_convenio_93 WHERE SERIE_ID = :codigo', { codigo }, transaction);
	for (const cfop of cfops) {
		await executar('INSERT INTO series_cfops_convenio_93 (SERIE_ID, CFOP) VALUES (:codigo, :cfop)', { codigo, cfop }, transaction);
	}
}

async function validar(corpo, atual, opcoes, numeracao = {}) {
	const { dados, cfops, problemas } = lerDados(corpo || {}, atual);
	if (!problemas.length) problemas.push(...(await problemasNoBanco(dados, atual, opcoes)));
	if (!problemas.length && atual) problemas.push(...(await problemasDeNumeracao(dados, atual, numeracao)));
	if (problemas.length) throw new ErroSerie('invalido', problemas.join(' '), { erros: problemas });
	return { dados, cfops };
}

/** Inclui a série com a configuração de impressão inicial do desktop. */
async function incluir(corpo, opcoes) {
	await estrutura();
	const { dados, cfops } = await validar(corpo, null, opcoes);
	if (dados.ult_nf < dados.prim_nf) throw new ErroSerie('invalido', 'O último número deve ser maior ou igual ao primeiro.', { erros: ['O último número deve ser maior ou igual ao primeiro.'] });
	Object.assign(dados, tabelas.impressaoPadrao(dados));
	const colunas = [...paraGravar(dados), ...Object.entries(tabelas.IMPRESSAO_INICIAL)];
	const codigo = await principal.transaction(async (transaction) => {
		const [id] = await executar(`INSERT INTO series (${colunas.map(([c]) => c).join(', ')}) VALUES (${colunas.map((_, i) => `:v${i}`).join(', ')})`,
			Object.fromEntries(colunas.map(([, v], i) => [`v${i}`, v])), transaction);
		await gravarCfops(id, cfops, transaction);
		return id;
	});
	return ler(codigo);
}

/**
 * Altera a série. `corpo.ult_nf_lido`: último número quando o formulário foi aberto; o último número só é
 * gravado se mudou na tela e se continua igual no banco (409 'conflito' quando alguém faturou nesse meio tempo).
 * Devolve { antes, depois } para o log.
 */
async function alterar(id, corpo, opcoes) {
	const codigo = codigoReal(id);
	const antes = await lerOuFalhar(codigo, opcoes.filialLiberada);
	const lido = corpo.ult_nf_lido === undefined || corpo.ult_nf_lido === '' ? antes.ult_nf : Number(corpo.ult_nf_lido);
	const mudouUlt = corpo.ult_nf !== undefined && corpo.ult_nf !== '' && Number(corpo.ult_nf) !== lido;
	const mudouPrim = Number(corpo.prim_nf ?? antes.prim_nf) !== Number(antes.prim_nf);
	const { dados, cfops } = await validar({ ...corpo, ult_nf: mudouUlt ? corpo.ult_nf : antes.ult_nf }, antes, opcoes, { mudouPrim, mudouUlt });

	if (mudouUlt && lido !== antes.ult_nf) throw conflitoDeNumeracao(antes.ult_nf);
	const mudouImpressao = dados.mod_sintegra !== antes.mod_sintegra || dados.origem !== antes.origem || dados.emissao_nfe !== antes.emissao_nfe;
	if (mudouImpressao) Object.assign(dados, tabelas.impressaoPadrao(dados));
	const { ult_nf: novoUltimo, ...semUltimo } = dados;

	await principal.transaction(async (transaction) => {
		const colunas = paraGravar(semUltimo);
		await executar(`UPDATE series SET ${colunas.map(([c], i) => `${c} = :v${i}`).join(', ')} WHERE CODIGO = :codigo`,
			{ ...Object.fromEntries(colunas.map(([, v], i) => [`v${i}`, v])), codigo }, transaction);
		if (mudouUlt) {
			// Só grava se ninguém faturou na série desde a leitura (o faturamento incrementa ULT_NF)
			const [, resultado] = await executar('UPDATE series SET ULT_NF = :novo WHERE CODIGO = :codigo AND ULT_NF = :lido',
				{ novo: novoUltimo, codigo, lido }, transaction);
			const afetadas = resultado && typeof resultado === 'object' ? resultado.affectedRows : resultado;
			if (!afetadas) {
				const [atual] = await consultar('SELECT ULT_NF ult FROM series WHERE CODIGO = :codigo', { codigo }, transaction);
				throw conflitoDeNumeracao(atual ? atual.ult : lido);
			}
		}
		await gravarCfops(codigo, cfops, transaction);
	});
	return { antes, depois: await ler(codigo) };
}

function conflitoDeNumeracao(atual) {
	const mensagem = `O último número desta série mudou para ${atual} enquanto você editava (houve faturamento). Nada foi gravado. Recarregue a série e confira a numeração.`;
	return new ErroSerie('conflito', mensagem, { ult_nf_atual: atual });
}

/** Usos de cada série: Map código -> ['3 faturamento(s)', ...]. */
async function usos(codigos) {
	const porCodigo = new Map();
	for (const codigo of codigos) {
		const lista = [];
		for (const uso of USOS()) {
			try {
				const [linha] = await consultar(uso.sql, { codigo });
				const qtd = Number(linha && linha.qtd) || 0;
				if (qtd > 0) lista.push(`${qtd.toLocaleString('pt-BR')} ${uso.nome}`);
			} catch (erro) {
				if (!TABELA_AUSENTE.includes(codigoDoErro(erro))) throw erro;
			}
		}
		if (lista.length) porCodigo.set(codigo, lista);
	}
	return porCodigo;
}

/**
 * Exclui as séries informadas, tudo ou nada: se alguma não existir, não for de empresa liberada ou estiver
 * em uso, nenhuma é excluída. Os CFOPs do Convênio 93/2015 saem junto. Devolve os registros (para o log).
 */
async function excluir(ids, { filialLiberada }) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroSerie('invalido', 'Informe as séries a excluir.');
	if (codigos.length > 100) throw new ErroSerie('invalido', 'Exclua no máximo 100 séries por vez.');

	const registros = [];
	for (const codigo of codigos) {
		const serie = await ler(codigo);
		if (!serie) throw new ErroSerie('nao_encontrado', `Série ${codigo} não encontrada. Nada foi excluído.`);
		if (!(await filialLiberada(serie.filial))) throw new ErroSerie('sem_acesso', `Você não tem acesso à empresa ${serie.filial}. Nada foi excluído.`);
		registros.push(serie);
	}

	const emUso = await usos(codigos);
	if (emUso.size) {
		const bloqueados = registros.filter((r) => emUso.has(codigoReal(r.codigo)))
			.map((r) => ({ codigo: r.codigo, nome: r.nome, usos: emUso.get(codigoReal(r.codigo)) }));
		const lista = bloqueados.map((b) => `${b.nome} (cód. ${b.codigo}): ${b.usos.join(', ')}`).join('; ');
		throw new ErroSerie('em_uso', `Nenhuma série foi excluída. Em uso: ${lista}.`, { bloqueados });
	}

	await principal.transaction(async (transaction) => {
		await executar('DELETE FROM series_cfops_convenio_93 WHERE SERIE_ID IN (:codigos)', { codigos }, transaction);
		await executar('DELETE FROM series WHERE CODIGO IN (:codigos)', { codigos }, transaction);
	});
	return registros;
}

module.exports = {
	ErroSerie, lerDados, validar, ler: lerOuFalhar, listar, incluir, alterar, usos, excluir, opcoesDaTela,
};
