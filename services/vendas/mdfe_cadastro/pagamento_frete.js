const documentos = require('../../../utils/documentos');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { dadosBancarios } = require('./pagamento');
const t = require('./tabelas');

/*
 * Pagamento do frete informado no próprio MDF-e (tabelas mdfe_pagamento, _componente e _parcela, só do SAX Web): regras,
 * leitura e gravação. Com algum pagamento aqui, a transmissão usa só ele; sem nenhum, vale o das parcelas do CT-e (pagamento.js).
 * As somas (componentes = contrato; adiantamento + parcelas = contrato) são regra do SAX: o leiaute não as confere.
 * Formato da tela: docs/mdfe/03_pagamento_frete.md.
 */

const PRI = () => bancoEmpresa.banco('principal');
const TABELAS = ['mdfe_pagamento', 'mdfe_pagamento_componente', 'mdfe_pagamento_parcela'];
const CNPJ_COM_LETRAS = 'tem letras: o MDF-e ainda não aceita o CNPJ alfanumérico. Informe um documento só com números.';
const SEM_TABELAS = 'O banco desta empresa ainda não tem o pagamento do frete no MDF-e. Atualize o banco pelo MaestriaTech desktop.';

const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const digitos = (v) => String(v ?? '').replace(/\D/g, '');
const sim = (v) => v === true || v === 'S' || v === 1 || v === '1' || v === 'true';
const vazio = (v) => v === null || v === undefined || texto(v) === '';
const tem = (dominio, valor) => Object.prototype.hasOwnProperty.call(dominio, valor);
const reais = (centavos) => (centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Valor em centavos: vazio = 0; NaN quando não é número, passa de duas casas ou não cabe na coluna. Aceita "1.234,56" e "1234.56". */
function centavos(v) {
	if (vazio(v)) return 0;
	let n = v;
	if (typeof v !== 'number') {
		const s = texto(v);
		if (/^-?\d+(\.\d+)?$/.test(s)) n = Number(s);
		else if (/^-?(\d+|\d{1,3}(\.\d{3})+)(,\d+)?$/.test(s)) n = Number(s.replace(/\./g, '').replace(',', '.'));
		else return NaN;
	}
	const c = Math.round(n * 100);
	return Number.isFinite(n) && Math.abs(n * 100 - c) < 1e-3 && Math.abs(c) < 1e15 ? c : NaN;
}

/** Data AAAA-MM-DD que existe no calendário, ou ''. */
function dataReal(v) {
	const s = String(v ?? '').slice(0, 10);
	if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s)) return '';
	const d = new Date(`${s}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
}

const comLetras = (v) => /[a-z]/i.test(texto(v));
/** Só os números do CPF ou CNPJ válido, ou ''. Com letras é recusado, nunca limpo: a nota técnica do MDF-e ainda não aceita o CNPJ alfanumérico. */
const cpfCnpj = (v) => {
	const d = comLetras(v) ? '' : digitos(v);
	return (d.length === 11 && documentos.cpfValido(d)) || (d.length === 14 && documentos.cnpjValido(d)) ? d : '';
};

/** Chave PIX como o leiaute pede (e-mail, CPF ou CNPJ só com números, telefone +55... ou chave aleatória), ou ''. */
function chavePix(v) {
	const s = texto(v);
	if (s.length > t.TAMANHOS.chave_pix) return '';
	if (s.includes('@')) return /^[\w.!#$%&'*+/=?^`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(s) ? s : '';
	if (s.startsWith('+')) return /^\+[\d\s().-]+$/.test(s) && /^55[1-9]{2}\d{8,9}$/.test(digitos(s)) ? `+${digitos(s)}` : '';
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return s;
	return /^[\d./-]+$/.test(s) ? cpfCnpj(s) : '';
}

function componentes(lista, contrato, erro) {
	if (!Array.isArray(lista) || !lista.length) { erro('informe ao menos um componente do valor (frete, vale-pedágio...).'); return []; }
	if (lista.length > t.LIMITES.pagamento_componentes) erro(`no máximo ${t.LIMITES.pagamento_componentes} componentes.`);
	let soma = 0;
	const dados = lista.slice(0, t.LIMITES.pagamento_componentes).map((c, i) => {
		const tipo = texto(c && c.tipo);
		const valor = centavos(c && c.valor);
		const descricao = texto(c && c.descricao);
		if (!tem(t.COMPONENTES_PAGAMENTO, tipo)) erro(`escolha o tipo do ${i + 1}º componente.`);
		if (!(valor > 0)) erro(`o valor do ${i + 1}º componente deve ser maior que zero, com até duas casas.`);
		if (tipo === 'OUTROS' && !descricao) erro(`descreva o ${i + 1}º componente, do tipo Outros (2 a 60 caracteres).`);
		else if (descricao && (descricao.length < 2 || descricao.length > 60)) erro(`a descrição do ${i + 1}º componente deve ter de 2 a 60 caracteres.`);
		soma += valor;
		return { tipo, valor: valor / 100, descricao: descricao || null };
	});
	if (contrato > 0 && soma > 0 && soma !== contrato) erro(`a soma dos componentes (${reais(soma)}) é diferente do valor do contrato (${reais(contrato)}).`);
	return dados;
}

function parcelas(lista, contrato, adiantamento, erro) {
	if (!lista.length) { erro('informe ao menos uma parcela: o pagamento é a prazo.'); return []; }
	if (lista.length > 999) erro('no máximo 999 parcelas.');
	const vistos = new Set();
	let soma = 0;
	const dados = lista.slice(0, 999).map((p, i) => {
		const informado = texto(p && p.numero);
		const numero = /^\d{1,3}$/.test(informado) ? Number(informado) : 0;
		const vencimento = dataReal(p && p.vencimento);
		const valor = centavos(p && p.valor);
		if (!numero) erro(`o número da ${i + 1}ª parcela deve ser de 1 a 999.`);
		else if (vistos.has(numero)) erro(`a parcela ${numero} está repetida.`);
		vistos.add(numero);
		if (!vencimento) erro(`o vencimento da ${i + 1}ª parcela é inválido.`);
		if (!(valor > 0)) erro(`o valor da ${i + 1}ª parcela deve ser maior que zero, com até duas casas.`);
		soma += valor;
		return { numero, vencimento, valor: valor / 100 };
	});
	if (contrato > 0 && soma > 0 && adiantamento >= 0 && adiantamento + soma !== contrato) {
		erro(`o adiantamento (${reais(adiantamento)}) mais as parcelas (${reais(soma)}) é diferente do valor do contrato (${reais(contrato)}).`);
	}
	return dados.sort((a, b) => a.numero - b.numero);
}

/** Onde o frete é recebido: só os campos do tipo escolhido (os dos outros tipos são recusados). */
function recebimento(p, erro) {
	const tipo = texto(p.recebimento);
	const dados = { recebimento: tipo, banco: null, agencia: null, chave_pix: null, cnpj_instituicao: null };
	if (!tem(t.RECEBIMENTOS_PAGAMENTO, tipo)) { erro('escolha onde o frete é recebido (conta bancária, PIX ou instituição de pagamento).'); return dados; }
	const doTipo = { CONTA_BANCARIA: ['banco', 'agencia'], PIX: ['chave_pix'], INSTITUICAO_PAGAMENTO: ['cnpj_instituicao'] }[tipo];
	const sobra = ['banco', 'agencia', 'chave_pix', 'cnpj_instituicao'].filter((c) => !doTipo.includes(c) && !vazio(p[c]));
	if (sobra.length) {
		const nomes = { banco: 'o banco', agencia: 'a agência', chave_pix: 'a chave PIX', cnpj_instituicao: 'o CNPJ da instituição' };
		erro(`o recebimento é por ${t.RECEBIMENTOS_PAGAMENTO[tipo]}: retire ${sobra.map((c) => nomes[c]).join(' e ')}.`);
	}
	if (tipo === 'CONTA_BANCARIA') {
		const conta = /^[\d.\s-]+$/.test(texto(p.banco)) && /^[\d.\s-]+$/.test(texto(p.agencia)) ? dadosBancarios(p.banco, p.agencia) : null;
		if (!conta) erro('informe o banco (3 a 5 números) e a agência (até 10 números, sem o dígito).');
		else Object.assign(dados, { banco: conta.codBanco, agencia: conta.codAgencia });
	} else if (tipo === 'PIX') {
		dados.chave_pix = chavePix(p.chave_pix) || null;
		if (!dados.chave_pix) erro('a chave PIX é inválida: informe e-mail, CPF ou CNPJ, telefone com +55 e DDD ou a chave aleatória.');
	} else {
		const cnpj = cpfCnpj(p.cnpj_instituicao);
		if (comLetras(p.cnpj_instituicao)) erro(`o CNPJ da instituição de pagamento ${CNPJ_COM_LETRAS}`);
		else if (cnpj.length !== 14) erro('o CNPJ da instituição de pagamento é inválido.');
		else dados.cnpj_instituicao = cnpj;
	}
	return dados;
}

function normalizarUm(p, erro) {
	const nome = texto(p.responsavel_nome);
	const documento = cpfCnpj(p.responsavel_documento);
	const contrato = centavos(p.valor_contrato);
	const forma = texto(p.forma);
	const adiantamento = centavos(p.valor_adiantamento);
	const antecipa = sim(p.antecipa_adiantamento);
	const antecipacao = vazio(p.antecipacao_parcelas) ? null : texto(p.antecipacao_parcelas);
	const lista = Array.isArray(p.parcelas) ? p.parcelas : [];
	if (nome && (nome.length < 2 || nome.length > 60)) erro('o nome do responsável deve ter de 2 a 60 caracteres.');
	if (comLetras(p.responsavel_documento)) erro(`o CPF/CNPJ do responsável pelo pagamento ${CNPJ_COM_LETRAS}`);
	else if (!documento) erro('o CPF/CNPJ do responsável pelo pagamento é inválido.');
	if (!(contrato > 0)) erro('o valor do contrato deve ser maior que zero, com até duas casas.');
	const dados = {
		responsavel_nome: nome, responsavel_documento: documento, valor_contrato: contrato / 100, forma, valor_adiantamento: adiantamento > 0 ? adiantamento / 100 : null,
		antecipa_adiantamento: antecipa, antecipacao_parcelas: antecipacao, alto_desempenho: sim(p.alto_desempenho), ...recebimento(p, erro), componentes: componentes(p.componentes, contrato, erro), parcelas: [],
	};
	if (!tem(t.FORMAS_PAGAMENTO, forma)) erro('escolha a forma de pagamento (à vista ou a prazo).');
	else if (forma === 'A_VISTA') {
		if (lista.length) erro('o pagamento à vista não tem parcelas.');
		if (adiantamento !== 0) erro('o pagamento à vista não tem adiantamento.');
		if (antecipa || antecipacao) erro('o pagamento à vista não tem antecipação.');
	} else {
		if (!(adiantamento >= 0)) erro('o valor do adiantamento é inválido.');
		if (antecipa && adiantamento === 0) erro('informe o valor do adiantamento para concordar em antecipá-lo.');
		if (antecipacao && !tem(t.ANTECIPACOES_PAGAMENTO, antecipacao)) erro('a opção de antecipação das parcelas é inválida.');
		dados.parcelas = parcelas(lista, contrato, adiantamento, erro);
	}
	return dados;
}

/** Normaliza a lista da tela. Devolve { pagamentos, problemas }, com todos os problemas de uma vez. */
function normalizar(lista) {
	const problemas = [];
	if (!Array.isArray(lista)) return { pagamentos: [], problemas: ['Os pagamentos do frete devem vir numa lista.'] };
	if (lista.length > t.LIMITES.pagamentos) problemas.push(`No máximo ${t.LIMITES.pagamentos} pagamentos do frete.`);
	const pagamentos = lista.slice(0, t.LIMITES.pagamentos)
		.map((p, i) => normalizarUm(p && typeof p === 'object' ? p : {}, (m) => problemas.push(`Pagamento do frete ${i + 1}: ${m}`)));
	return { pagamentos, problemas };
}

const TABELA_AUSENTE = (e) => [e, e.original, e.parent].some((x) => x && x.code === 'ER_NO_SUCH_TABLE');

/**
 * Pagamentos gravados no MDF-e, no formato da tela. Só a falta das tabelas vira lista vazia: qualquer outra falha sobe, para a
 * transmissão não trocar em silêncio o pagamento do MDF-e pelo do CT-e.
 */
async function ler(consultar, id, tr = null) {
	const valores = { id: Number(id) || 0 };
	let linhas;
	try {
		linhas = await consultar(`SELECT ID AS id, RESPONSAVEL_NOME AS responsavel_nome, RESPONSAVEL_DOCUMENTO AS responsavel_documento, VALOR_CONTRATO AS valor_contrato, FORMA_PAGAMENTO AS forma,
			VALOR_ADIANTAMENTO AS valor_adiantamento, ANTECIPA_ADIANTAMENTO AS antecipa_adiantamento, ANTECIPACAO_PARCELAS AS antecipacao_parcelas, ALTO_DESEMPENHO AS alto_desempenho,
			RECEBIMENTO AS recebimento, BANCO AS banco, AGENCIA AS agencia, CHAVE_PIX AS chave_pix, CNPJ_INSTITUICAO AS cnpj_instituicao
			FROM ${PRI()}.mdfe_pagamento WHERE CODIGO_MDFE = :id ORDER BY ID`, valores, tr);
	} catch (e) {
		if (TABELA_AUSENTE(e)) return [];
		throw e;
	}
	if (!linhas.length) return [];
	const itens = await consultar(`SELECT C.PAGAMENTO_ID AS pagamento, C.TIPO AS tipo, C.VALOR AS valor, C.DESCRICAO AS descricao FROM ${PRI()}.mdfe_pagamento_componente C
		JOIN ${PRI()}.mdfe_pagamento P ON P.ID = C.PAGAMENTO_ID WHERE P.CODIGO_MDFE = :id ORDER BY C.ID`, valores, tr);
	const prazos = await consultar(`SELECT X.PAGAMENTO_ID AS pagamento, X.NUMERO AS numero, DATE_FORMAT(X.VENCIMENTO, '%Y-%m-%d') AS vencimento, X.VALOR AS valor FROM ${PRI()}.mdfe_pagamento_parcela X
		JOIN ${PRI()}.mdfe_pagamento P ON P.ID = X.PAGAMENTO_ID WHERE P.CODIGO_MDFE = :id ORDER BY X.NUMERO`, valores, tr);
	return linhas.map(({ id: codigo, ...p }) => ({
		...p, valor_contrato: Number(p.valor_contrato) || 0, valor_adiantamento: Number(p.valor_adiantamento) || null, antecipa_adiantamento: p.antecipa_adiantamento === 'S', alto_desempenho: p.alto_desempenho === 'S',
		componentes: itens.filter((x) => x.pagamento === codigo).map((x) => ({ tipo: x.tipo, valor: Number(x.valor) || 0, descricao: x.descricao || null })),
		parcelas: prazos.filter((x) => x.pagamento === codigo).map((x) => ({ numero: Number(x.numero), vencimento: x.vencimento, valor: Number(x.valor) || 0 })),
	}));
}

/** Troca os pagamentos do MDF-e pelos da lista já normalizada (vazia = apaga). As linhas filhas saem pela chave estrangeira. */
async function gravar({ executar, inserir }, codigo, lista, tr) {
	await executar(`DELETE FROM ${PRI()}.mdfe_pagamento WHERE CODIGO_MDFE = :codigo`, { codigo }, tr);
	for (const p of lista) {
		const pagamento = await inserir(`INSERT INTO ${PRI()}.mdfe_pagamento (CODIGO_MDFE, RESPONSAVEL_NOME, RESPONSAVEL_DOCUMENTO, VALOR_CONTRATO, FORMA_PAGAMENTO, VALOR_ADIANTAMENTO, ANTECIPA_ADIANTAMENTO,
			ANTECIPACAO_PARCELAS, ALTO_DESEMPENHO, RECEBIMENTO, BANCO, AGENCIA, CHAVE_PIX, CNPJ_INSTITUICAO)
			VALUES (:codigo, :nome, :documento, :contrato, :forma, :adiantamento, :antecipa, :antecipacao, :alto, :recebimento, :banco, :agencia, :pix, :instituicao)`, {
			codigo, nome: p.responsavel_nome, documento: p.responsavel_documento, contrato: p.valor_contrato, forma: p.forma, adiantamento: p.valor_adiantamento, antecipa: p.antecipa_adiantamento ? 'S' : 'N',
			antecipacao: p.antecipacao_parcelas, alto: p.alto_desempenho ? 'S' : 'N', recebimento: p.recebimento, banco: p.banco, agencia: p.agencia, pix: p.chave_pix, instituicao: p.cnpj_instituicao,
		}, tr);
		for (const c of p.componentes) {
			await inserir(`INSERT INTO ${PRI()}.mdfe_pagamento_componente (PAGAMENTO_ID, TIPO, VALOR, DESCRICAO) VALUES (:pagamento, :tipo, :valor, :descricao)`, { pagamento, ...c }, tr);
		}
		for (const x of p.parcelas) {
			await inserir(`INSERT INTO ${PRI()}.mdfe_pagamento_parcela (PAGAMENTO_ID, NUMERO, VENCIMENTO, VALOR) VALUES (:pagamento, :numero, :vencimento, :valor)`, { pagamento, ...x }, tr);
		}
	}
}

/** Um pagamento em texto, para o histórico. */
function descrever(p) {
	const dataBr = (d) => String(d).split('-').reverse().join('/');
	const valor = (v) => reais(centavos(v));
	const onde = {
		CONTA_BANCARIA: `banco ${p.banco} agência ${p.agencia}`, PIX: `PIX ${p.chave_pix}`, INSTITUICAO_PAGAMENTO: `instituição de pagamento ${documentos.formatar(p.cnpj_instituicao)}`,
	}[p.recebimento];
	return [
		`R$ ${valor(p.valor_contrato)} ${p.forma === 'A_PRAZO' ? 'a prazo' : 'à vista'}`, `pago por ${[p.responsavel_nome, documentos.formatar(p.responsavel_documento)].filter(Boolean).join(' ')}`, `recebido em ${onde}`,
		p.componentes.map((c) => `${t.COMPONENTES_PAGAMENTO[c.tipo]}${c.descricao ? ` (${c.descricao})` : ''} ${valor(c.valor)}`).join(' + '),
		p.valor_adiantamento ? `adiantamento ${valor(p.valor_adiantamento)}${p.antecipa_adiantamento ? ' (pode ser antecipado)' : ''}` : '',
		p.parcelas.map((x) => `parcela ${x.numero} em ${dataBr(x.vencimento)} ${valor(x.valor)}`).join(', '),
		p.antecipacao_parcelas ? `antecipação das parcelas: ${t.ANTECIPACOES_PAGAMENTO[p.antecipacao_parcelas].toLowerCase()}` : '', p.alto_desempenho ? 'alto desempenho' : '',
	].filter(Boolean).join('; ');
}

/** De onde sai o pagamento que vai no XML: 'MDFE', 'CTE' (algum CT-e com parcelas e conta) ou null. */
const origem = (doMdfe, doCte) => {
	if (doMdfe.length) return 'MDFE';
	return doCte.some((p) => p.parcelas.length && p.banco) ? 'CTE' : null;
};

module.exports = { TABELAS, SEM_TABELAS, normalizar, ler, gravar, descrever, origem, chavePix, centavos };
