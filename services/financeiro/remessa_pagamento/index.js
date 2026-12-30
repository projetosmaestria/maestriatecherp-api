const crypto = require('crypto');
const b = require('../baixa/banco');
const baixa = require('../baixa');
const cnab = require('./cnab240_sicredi');
const boleto = require('./boleto');
const du = require('./dias_uteis');
const agenciaBancaria = require('../../../utils/agencia_bancaria');
const notificacao = require('../../../utils/notificacao');
const { ErroRemessa } = require('./erro');
const convenioApi = require('./convenio_api');
const sicoob = require('./sicoob_api');

/*
 * Pagamento por remessa — Financeiro > Pagamentos por remessa (permissão 1024). Dois canais, conforme o convênio: arquivo
 * CNAB 240 (Sicredi; canal IB ou VAN) e direto na API do banco (Sicoob; canal API, envio_api.js). Muda só como o lote
 * chega ao banco e como volta a resposta; títulos, pendências, liberação, travas e baixa são os mesmos.
 *
 * O título a pagar autorizado (AP na alçada; nas empresas sem alçada, "liberado para pagamento" = S) cujo tipo de
 * pagamento está ligado a um convênio vai para o banco já agendado para o vencimento (próximo dia útil quando cai em
 * fim de semana/feriado). O banco devolve o retorno: BD = agendado, 00 = pago (baixa automática na conta do convênio
 * pelo serviço único de baixa, sem conciliar), outros códigos = recusado (o título volta a poder ser enviado).
 *
 *   Convênio (pagamento_convenio + _tipo)   uma conta movimento, código do convênio, NSA, liberação (M = o Financeiro
 *                                           libera o lote; A = liberado ao gerar), horário de corte, canal
 *   Título (pagamento_titulo)               boleto informado e situação no banco: NE, RE (em remessa), AG, PG, ER, CA
 *   Remessa (pagamento_remessa + _item)     arquivo gerado (G), liberado (L), enviado/baixado (E), com retorno (R),
 *                                           descartado (D); tipo I (inclusão) ou C (cancelamento, posições 15–17 = 999)
 *   Retorno (pagamento_retorno)             arquivo importado (hash único: nunca processado duas vezes)
 *
 * Forma de cada título: boleto informado no título → BOLETO; senão chave PIX do fornecedor → PIX; senão conta do
 * fornecedor → CREDITO (conta Sicredi de até 6 dígitos) ou TED. Faltando dado, o título fica em "Títulos a enviar"
 * com o motivo e o Financeiro recebe aviso antes do vencimento. Título vencido não entra sozinho: o Financeiro inclui
 * com pagamento hoje. Trava contra pagamento em dobro: título em remessa ou agendado não é baixado à mão nem excluído
 * (gatilhos de ct_pagar, script_ct_pagar_gatilhos.sql); alterado depois do envio, fica marcado para cancelamento.
 */

const FIN = b.FIN;
const PRI = b.PRI;
const PUB = b.PUB;

const FORMAS = { BOLETO: 'Boleto', PIX: 'PIX', TED: 'TED', CREDITO: 'Crédito em conta do mesmo banco' };
const SITUACOES_TITULO = { NE: 'Não enviado', RE: 'Enviado ao banco', AG: 'Agendado no banco', PG: 'Pago pelo banco', ER: 'Recusado pelo banco', CA: 'Envio cancelado' };
const SITUACOES_REMESSA = { G: 'Aguardando liberação', L: 'Liberada para envio', E: 'Enviada ao banco', R: 'Com retorno', D: 'Descartada' };
const SITUACOES_ITEM = { EN: 'Enviado', AG: 'Agendado', PG: 'Pago', ER: 'Recusado', CA: 'Cancelado' };
const TIPOS_PIX = ['TELEFONE', 'EMAIL', 'CPF_CNPJ', 'ALEATORIA'];
const TIPOS_CONTA = ['CC', 'PG', 'PP'];
// Bancos atendidos e os canais de cada um
const BANCOS = { 748: { nome: 'Sicredi', canais: ['IB', 'VAN'] }, 756: { nome: 'Sicoob', canais: ['API'] } };
const CANAIS = { IB: 'Internet Banking', VAN: 'VAN', API: 'API do banco' };
// Remessa sem arquivo (canal API): reconhecida pelo nome, que não muda se o convênio mudar de canal depois
const PREFIXO_API = 'API-';
const LIMITE_TITULOS = 5000;
const ENVIAVEIS = ['NE', 'ER', 'CA'];

const dig = (v) => String(v ?? '').replace(/\D/g, '');
// Código do convênio no banco: letras e números (Sicredi X(4), ex.: 7SRH), em maiúsculas
const codigoConvenio = (v) => String(v ?? '').replace(/[^0-9a-z]/gi, '').toUpperCase();
const txt = (v) => String(v ?? '').trim();
const semTabela = (e) => /ER_NO_SUCH_TABLE|doesn't exist/i.test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`);
const agoraTexto = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };

// ---------- documentos e chaves ----------

function cpfValido(c) {
	const d = dig(c);
	if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
	const dv = (n) => { let s = 0; for (let i = 0; i < n; i += 1) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
	return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
function cnpjValido(c) {
	const d = dig(c);
	if (d.length !== 14 || /^(\d)\1+$/.test(d)) return false;
	const dv = (n) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < n; i += 1) s += Number(d[i]) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
	return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const documentoValido = (c) => cpfValido(c) || cnpjValido(c);
const tipoInscricao = (c) => (dig(c).length === 11 ? 1 : 2);

/** Tipo da chave PIX quando não há dúvida (e-mail, aleatória, +55..., CNPJ). CPF × telefone de 11 dígitos: null. */
function inferirTipoPix(chave) {
	const c = txt(chave);
	if (!c) return null;
	if (c.includes('@')) return 'EMAIL';
	if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c)) return 'ALEATORIA';
	if (/^\+\d{12,13}$/.test(c.replace(/[\s()-]/g, ''))) return 'TELEFONE';
	const d = dig(c);
	if (d.length === 14 && cnpjValido(d)) return 'CPF_CNPJ';
	if (d.length === 11 && cpfValido(d) && !/^\d{2}9/.test(d)) return 'CPF_CNPJ';
	return null;
}

/** Chave no formato do manual: telefone +55DDNNNNNNNNN, e-mail minúsculo, CPF/CNPJ só dígitos. */
function chavePixNormalizada(tipo, chave) {
	const c = txt(chave);
	if (tipo === 'EMAIL') return c.toLowerCase();
	if (tipo === 'TELEFONE') { const d = dig(c); return `+${d.length <= 11 ? `55${d}` : d}`; }
	if (tipo === 'CPF_CNPJ') return dig(c);
	return c.toLowerCase();
}

// ---------- feriados e datas ----------

const amanha = (dia) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

async function feriadosExtras(filial = 0, t = null) {
	const linhas = await b.consultar(`SELECT DATE_FORMAT(DATA, '%Y-%m-%d') AS data FROM ${FIN()}.feriado_bancario WHERE FILIAL IN (0, :f)`, { f: Number(filial) || 0 }, t)
		.catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
	return linhas.map((l) => l.data);
}

async function listarFeriados() {
	return b.consultar(`SELECT ID AS id, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, DESCRICAO AS descricao, FILIAL AS filial
		FROM ${FIN()}.feriado_bancario ORDER BY DATA DESC LIMIT 500`);
}

async function salvarFeriado({ id, data, descricao, filial }) {
	const dia = b.dataValida(data);
	const erros = [];
	if (!dia) erros.push('Informe a data do feriado.');
	if (!txt(descricao)) erros.push('Informe a descrição do feriado.');
	if (erros.length) throw new ErroRemessa(422, erros.join(' '), { erros });
	const repl = { data: dia, descricao: txt(descricao).slice(0, 100), filial: Number(filial) || 0, id: Number(id) || 0 };
	const [dup] = await b.consultar(`SELECT ID AS id FROM ${FIN()}.feriado_bancario WHERE DATA = :data AND FILIAL = :filial AND ID <> :id`, repl);
	if (dup) throw new ErroRemessa(409, 'Já existe um feriado nessa data para essa empresa.');
	if (repl.id) {
		await b.executar(`UPDATE ${FIN()}.feriado_bancario SET DATA = :data, DESCRICAO = :descricao, FILIAL = :filial WHERE ID = :id`, repl);
		return repl.id;
	}
	return b.inserir(`INSERT INTO ${FIN()}.feriado_bancario (DATA, DESCRICAO, FILIAL) VALUES (:data, :descricao, :filial)`, repl);
}

function excluirFeriado(id) {
	return b.executar(`DELETE FROM ${FIN()}.feriado_bancario WHERE ID = :id`, { id: Number(id) || 0 });
}

// ---------- convênios ----------

const SQL_CONVENIO = (extras = '') => `SELECT c.ID AS id, c.CONTA_ID AS conta_id, TRIM(m.NOME) AS conta_nome, m.FILIAL AS filial, TRIM(m.BANCO) AS conta_banco,
		TRIM(m.AGENCIA) AS conta_agencia, TRIM(m.CONTA) AS conta_numero, c.BANCO AS banco, c.CONVENIO AS convenio, c.NSA AS nsa,
		c.LIBERACAO AS liberacao, TIME_FORMAT(c.HORARIO_CORTE, '%H:%i') AS horario_corte, c.CANAL AS canal, c.VERSAO_ARQUIVO AS versao_arquivo,
		c.VERSAO_LOTE AS versao_lote, c.FINALIDADE_TED AS finalidade_ted, c.ATIVO AS ativo${extras},
		(SELECT GROUP_CONCAT(x.TIPO_PAGAMENTO_ID ORDER BY x.TIPO_PAGAMENTO_ID) FROM ${FIN()}.pagamento_convenio_tipo x WHERE x.CONVENIO_ID = c.ID) AS tipos
	FROM ${FIN()}.pagamento_convenio c LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = c.CONTA_ID`;

const convenioDe = (l) => (l ? { ...convenioApi.normalizar(l), canal_nome: CANAIS[l.canal] || l.canal, banco_nome: (BANCOS[l.banco] || {}).nome || '', nsa: Number(l.nsa) || 0, tipos: String(l.tipos || '').split(',').filter(Boolean).map(Number) } : null);

async function listarConvenios(t = null) {
	const linhas = await b.consultar(`${SQL_CONVENIO(await convenioApi.instalada(t) ? convenioApi.SQL_COLUNAS : '')} ORDER BY c.ATIVO DESC, m.NOME`, {}, t).catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
	const tipos = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${FIN()}.tip_rece`, {}, t);
	const nomes = new Map(tipos.map((x) => [Number(x.codigo), x.nome]));
	return linhas.map(convenioDe).map((c) => ({ ...c, tipos_nomes: c.tipos.map((x) => ({ codigo: x, nome: nomes.get(x) || `Tipo ${x}` })) }));
}

async function lerConvenio(id, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`${SQL_CONVENIO(await convenioApi.instalada(t) ? convenioApi.SQL_COLUNAS : '')} WHERE c.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return convenioDe(l);
}

/** Inclui ou altera o convênio. Devolve { id, antes, depois } (para a auditoria). */
async function salvarConvenio(dados, usuario) {
	const id = Number(dados.id) || 0;
	return b.emTransacao(null, async (t) => {
		const antes = id ? await lerConvenio(id, t, { travar: true }) : null;
		if (id && !antes) throw new ErroRemessa(404, 'Convênio não encontrado.');
		const erros = [];
		const contaId = Number(dados.conta_id) || 0;
		const [conta] = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TIPO_CONTA AS tipo, TRIM(BANCO) AS banco, TRIM(AGENCIA) AS agencia, TRIM(CONTA) AS conta
			FROM ${FIN()}.ct_mvto WHERE CODIGO = :c`, { c: contaId }, t);
		const banco = conta ? dig(conta.banco).slice(0, 3) : '';
		const perfil = BANCOS[banco] || BANCOS[748];
		if (!conta) erros.push('Escolha a conta movimento de débito dos pagamentos.');
		else {
			if (conta.tipo !== 'B') erros.push(`A conta ${conta.nome} não é uma conta bancária.`);
			if (!BANCOS[banco]) erros.push(`A conta ${conta.nome} não é do Sicredi (748) nem do Sicoob (756): por enquanto os pagamentos ao banco atendem só esses dois.`);
			if (!dig(conta.agencia) || !dig(conta.conta)) erros.push(`A conta ${conta.nome} está sem agência ou número da conta no cadastro de Contas movimento.`);
		}
		const canal = perfil.canais.includes(dados.canal) ? dados.canal : perfil.canais[0];
		const api = canal === 'API';
		if (api && !await convenioApi.instalada(t)) erros.push('O pagamento pela API do Sicoob ainda não foi instalado no banco desta empresa (script_pagamento_sicoob_api.sql). Fale com o suporte da MaestriaTech.');
		// Na API não há código de convênio: o banco reconhece a empresa pelo client_id e pelo certificado
		const convenio = api ? 'API' : codigoConvenio(dados.convenio);
		if (!api && !/^[0-9A-Z]{3,4}$/.test(convenio)) erros.push('O código do convênio tem 3 ou 4 caracteres, com letras e números (ex.: 7SRH), como o Sicredi informa ao contratar o pagamento a fornecedor.');
		const liberacao = ['M', 'A'].includes(dados.liberacao) ? dados.liberacao : 'M';
		const horario = /^\d{2}:\d{2}$/.test(txt(dados.horario_corte)) ? txt(dados.horario_corte) : '14:00';
		const vArq = /^\d{3}$/.test(txt(dados.versao_arquivo)) ? txt(dados.versao_arquivo) : '089';
		const vLote = /^\d{3}$/.test(txt(dados.versao_lote)) ? txt(dados.versao_lote) : '045';
		const finalidade = /^\d{5}$/.test(txt(dados.finalidade_ted)) ? txt(dados.finalidade_ted) : '00005';
		const ativo = dados.ativo === 'N' ? 'N' : 'S';
		const tipos = [...new Set((Array.isArray(dados.tipos) ? dados.tipos : String(dados.tipos || '').split(',')).map(Number).filter((x) => x > 0))];
		if (!tipos.length) erros.push('Escolha os tipos de pagamento cujos títulos vão por este convênio.');
		if (tipos.length) {
			const existem = await b.consultar(`SELECT CODIGO AS codigo FROM ${FIN()}.tip_rece WHERE CODIGO IN (:tipos)`, { tipos }, t);
			const faltam = tipos.filter((x) => !existem.some((e) => Number(e.codigo) === x));
			if (faltam.length) erros.push(`Tipo(s) de pagamento não encontrado(s): ${faltam.join(', ')}.`);
			const outros = await b.consultar(`SELECT x.TIPO_PAGAMENTO_ID AS tipo, TRIM(m.NOME) AS conta FROM ${FIN()}.pagamento_convenio_tipo x
				JOIN ${FIN()}.pagamento_convenio c ON c.ID = x.CONVENIO_ID LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = c.CONTA_ID
				WHERE x.TIPO_PAGAMENTO_ID IN (:tipos) AND x.CONVENIO_ID <> :id`, { tipos, id }, t);
			for (const o of outros) erros.push(`O tipo de pagamento ${o.tipo} já está no convênio da conta ${o.conta}.`);
		}
		const [dup] = await b.consultar(`SELECT ID AS id FROM ${FIN()}.pagamento_convenio WHERE CONTA_ID = :c AND ID <> :id`, { c: contaId, id }, t);
		if (dup) erros.push('Essa conta movimento já tem um convênio de pagamento.');
		let nsa = antes ? antes.nsa : 0;
		if (dados.nsa !== undefined && dados.nsa !== '' && dados.nsa !== null) {
			const pedido = Number(dados.nsa);
			const [ult] = await b.consultar(`SELECT IFNULL(MAX(NSA), 0) AS n FROM ${FIN()}.pagamento_remessa WHERE CONVENIO_ID = :id AND SITUACAO <> 'D'`, { id }, t);
			if (!Number.isInteger(pedido) || pedido < 0 || pedido > 999999) erros.push('O último número de arquivo (NSA) deve ser um número inteiro.');
			else if (pedido < Number(ult.n)) erros.push(`O último número de arquivo não pode ser menor que o da última remessa gerada (${ult.n}).`);
			else nsa = pedido;
		}
		if (antes && antes.canal === 'API' && (!api || antes.conta_id !== contaId)) {
			const [p] = await b.consultar(`SELECT COUNT(*) AS n FROM ${FIN()}.pagamento_remessa_item i JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID
				WHERE r.CONVENIO_ID = :id AND r.SITUACAO <> 'D' AND i.SITUACAO IN ('EN', 'AG')`, { id }, t);
			if (Number(p.n)) erros.push(`Há ${p.n} pagamento(s) deste convênio ainda em andamento no banco: espere terminarem para trocar a conta ou o canal.`);
		}
		const credenciais = api ? convenioApi.conferir({ ...dados, ativo }, antes, erros) : null;
		if (erros.length) throw new ErroRemessa(422, erros.join('<br>'), { erros });
		const repl = { id, banco, conta: contaId, convenio, nsa, liberacao, horario: `${horario}:00`, canal, vArq, vLote, finalidade, ativo, u: Number(usuario) || 0, agora: agoraTexto() };
		let novoId = id;
		if (id) {
			await b.executar(`UPDATE ${FIN()}.pagamento_convenio SET CONTA_ID = :conta, BANCO = :banco, CONVENIO = :convenio, NSA = :nsa, LIBERACAO = :liberacao, HORARIO_CORTE = :horario,
				CANAL = :canal, VERSAO_ARQUIVO = :vArq, VERSAO_LOTE = :vLote, FINALIDADE_TED = :finalidade, ATIVO = :ativo, ATUALIZADO_EM = :agora, ATUALIZADO_POR = :u
				WHERE ID = :id`, repl, t);
		} else {
			novoId = await b.inserir(`INSERT INTO ${FIN()}.pagamento_convenio (CONTA_ID, BANCO, CONVENIO, NSA, LIBERACAO, HORARIO_CORTE, CANAL, VERSAO_ARQUIVO, VERSAO_LOTE,
				FINALIDADE_TED, ATIVO, CRIADO_EM, CRIADO_POR, ATUALIZADO_EM, ATUALIZADO_POR)
				VALUES (:conta, :banco, :convenio, :nsa, :liberacao, :horario, :canal, :vArq, :vLote, :finalidade, :ativo, :agora, :u, :agora, :u)`, repl, t);
		}
		if (credenciais) await convenioApi.gravar(novoId, credenciais, t);
		await b.executar(`DELETE FROM ${FIN()}.pagamento_convenio_tipo WHERE CONVENIO_ID = :id`, { id: novoId }, t);
		for (const tipo of tipos) await b.executar(`INSERT INTO ${FIN()}.pagamento_convenio_tipo (CONVENIO_ID, TIPO_PAGAMENTO_ID) VALUES (:id, :tipo)`, { id: novoId, tipo }, t);
		return { id: novoId, antes, depois: await lerConvenio(novoId, t), a1_trocado: !!(credenciais && credenciais.a1), client_id_trocado: !!(credenciais && credenciais.clientId) };
	});
}

async function excluirConvenio(id) {
	return b.emTransacao(null, async (t) => {
		const c = await lerConvenio(id, t, { travar: true });
		if (!c) throw new ErroRemessa(404, 'Convênio não encontrado.');
		const [uso] = await b.consultar(`SELECT COUNT(*) AS n FROM ${FIN()}.pagamento_remessa WHERE CONVENIO_ID = :id`, { id: c.id }, t);
		if (Number(uso.n)) throw new ErroRemessa(409, `O convênio já tem ${uso.n} remessa(s) e não pode ser excluído: inative-o.`, { vinculos: [{ tabela: 'Remessas de pagamento', quantidade: Number(uso.n) }] });
		await b.executar(`DELETE FROM ${FIN()}.pagamento_convenio_tipo WHERE CONVENIO_ID = :id`, { id: c.id }, t);
		await b.executar(`DELETE FROM ${FIN()}.pagamento_convenio WHERE ID = :id`, { id: c.id }, t);
		return c;
	});
}

/** Dados da empresa dona da conta do convênio (header do arquivo). */
async function empresaDoConvenio(conv, t = null) {
	const [m] = await b.consultar(`SELECT m.FILIAL AS filial, TRIM(m.BANCO) AS banco, TRIM(m.AGENCIA) AS agencia, TRIM(m.CONTA) AS conta, TRIM(e.CNPJ) AS cnpj, TRIM(e.RAZAO_SOCIAL) AS razao,
			TRIM(e.ENDERECO) AS endereco, TRIM(e.NUMERO) AS numero, TRIM(e.CIDADE) AS cidade, TRIM(e.CEP) AS cep, TRIM(e.ESTADO) AS uf
		FROM ${FIN()}.ct_mvto m LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = m.FILIAL WHERE m.CODIGO = :c`, { c: conv.conta_id }, t);
	if (!m) throw new ErroRemessa(422, 'A conta movimento do convênio não existe mais.');
	// Sicredi: "0723.34" é cooperativa 0723 + posto 34; o arquivo leva só a cooperativa (utils/agencia_bancaria.js)
	const ag = agenciaBancaria.agencia(m.agencia, m.banco || agenciaBancaria.SICREDI);
	const cc = du.separarDv(m.conta);
	const erros = [];
	if (!documentoValido(m.cnpj)) erros.push(`O CNPJ da empresa ${m.filial} (dona da conta do convênio) está vazio ou inválido no cadastro de Empresas.`);
	if (!ag.numero || !cc.numero || !cc.dv) erros.push('A agência ou a conta (com o dígito depois do "-") da conta do convênio estão incompletas em Contas movimento.');
	if (erros.length) throw new ErroRemessa(422, erros.join('<br>'), { erros });
	return {
		filial: m.filial,
		dados: {
			tipoInscricao: tipoInscricao(m.cnpj), documento: dig(m.cnpj), nome: m.razao || '', agencia: ag.numero, agenciaDv: ag.dv, conta: cc.numero, contaDv: cc.dv, convenio: conv.convenio,
			endereco: { logradouro: m.endereco || '', numero: dig(m.numero), complemento: '', cidade: m.cidade || '', cep: dig(m.cep), uf: m.uf || '' },
		},
	};
}

// ---------- títulos ----------

/**
 * Andamento do título enviado pela API (pt = pagamento_titulo, i = item do envio, r = remessa): AGUARDA_DIA (o PIX e a
 * transferência só saem no dia), ASSINATURA, CONFERIR (o banco não respondeu), PROCESSANDO; '' fora da API.
 */
const MINUTOS_CONFERIR = 2;
/** Envio sem resposta gravado antes deste horário (local, como ATUALIZADO_EM) já pode ser conferido. */
function limiteConferir() {
	const d = new Date(Date.now() - MINUTOS_CONFERIR * 60000);
	const p2 = (x) => String(x).padStart(2, '0');
	return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
function sqlAndamento() {
	return `CASE WHEN pt.SITUACAO <> 'RE' OR r.ID IS NULL OR r.NOME_ARQUIVO NOT LIKE '${PREFIXO_API}%' OR i.SITUACAO <> 'EN' THEN ''
		WHEN r.SITUACAO = 'G' THEN 'LIBERACAO' WHEN i.CHAVE_ENVIO = '' THEN 'AGUARDA_DIA' WHEN pt.AGUARDA_ASSINATURA = 'S' THEN 'ASSINATURA'
		WHEN i.ID_BANCO = '' AND i.ATUALIZADO_EM < '${limiteConferir()}' THEN 'CONFERIR' ELSE 'PROCESSANDO' END`;
}
const ANDAMENTOS = {
	LIBERACAO: 'Aguardando liberação', AGUARDA_DIA: 'Na fila do envio', ASSINATURA: 'Aguardando assinatura no banco', CONFERIR: 'Conferir no banco', PROCESSANDO: 'Em processamento no banco',
};
const nomeSituacao = (situacao, andamento) => ANDAMENTOS[andamento] || SITUACOES_TITULO[situacao] || situacao;
const SQL_ANDAMENTO_JOIN = () => `LEFT JOIN ${FIN()}.pagamento_remessa_item i ON i.ID = pt.ITEM_ID LEFT JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID`;

const SQL_TITULOS = (api) => `
	SELECT p.CODIGO AS codigo, p.FILIAL AS filial, TRIM(p.DOCUMENTO) AS documento, p.PARCELA AS parcela, p.FORNECEDOR AS fornecedor,
	       p.VALOR AS valor, IFNULL(p.DESCONTO, 0) AS desconto, IFNULL(p.JUROS, 0) AS juros, IFNULL(p.VALOR_MULTA, 0) AS multa,
	       DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, p.TIPO_PAGAMENTO AS tipo_pagamento, TRIM(tr.NOME) AS tipo_pagamento_nome,
	       IFNULL(p.LIBERADO_PAGAMENTO, 'N') AS liberado, a.SITUACAO AS alcada, ct.CONVENIO_ID AS convenio_id,
	       IFNULL(pt.SITUACAO, 'NE') AS situacao, IFNULL(pt.CANCELAR, 'N') AS cancelar, IFNULL(pt.MOTIVO, '') AS motivo, IFNULL(pt.FORMA, '') AS forma_envio,
	       IFNULL(pt.ITEM_ID, 0) AS item_id, DATE_FORMAT(pt.DATA_AGENDADA, '%Y-%m-%d') AS data_agendada,
	       IFNULL(pt.CODIGO_BARRAS, '') AS codigo_barras, IFNULL(pt.LINHA_DIGITAVEL, '') AS linha_digitavel, IFNULL(pt.BOLETO_VALOR, 0) AS boleto_valor,
	       IFNULL(pt.BENEFICIARIO_DOC, '') AS beneficiario_doc, IFNULL(pt.BENEFICIARIO_NOME, '') AS beneficiario_nome,
	       TRIM(f.RAZAO_SOCIAL) AS razao, TRIM(f.NOME_FANTASIA) AS fantasia, TRIM(f.CNPJ) AS cnpj, TRIM(f.BANCO) AS banco, TRIM(f.AGENCIA) AS agencia,
	       TRIM(f.CONTA) AS conta, TRIM(f.NOME_TITULAR_CONTA) AS titular, TRIM(f.CHAVE_PIX) AS chave_pix,
	       IFNULL(fd.PIX_TIPO, '') AS pix_tipo, IFNULL(fd.TIPO_CONTA, 'CC') AS tipo_conta, IFNULL(fd.DOCUMENTO_TITULAR, '') AS documento_titular,
	       IFNULL(bk.ISPB, '') AS ispb, ${api ? `IFNULL(${sqlAndamento()}, '')` : "''"} AS andamento
	  FROM ${FIN()}.ct_pagar p
	  JOIN ${FIN()}.pagamento_convenio_tipo ct ON ct.TIPO_PAGAMENTO_ID = p.TIPO_PAGAMENTO
	  JOIN ${FIN()}.pagamento_convenio cv ON cv.ID = ct.CONVENIO_ID
	  LEFT JOIN ${FIN()}.tip_rece tr ON tr.CODIGO = p.TIPO_PAGAMENTO
	  LEFT JOIN ${FIN()}.aprovacao_titulo a ON a.PAGAR_ID = p.CODIGO
	  LEFT JOIN ${FIN()}.pagamento_titulo pt ON pt.PAGAR_ID = p.CODIGO
	  ${api ? SQL_ANDAMENTO_JOIN() : ''}
	  LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
	  LEFT JOIN ${PUB()}.fornecedor_dados_pagamento fd ON fd.FORNECEDOR_ID = p.FORNECEDOR
	  LEFT JOIN ${PUB()}.bancos bk ON bk.CODIGO = f.BANCO`;

const SQL_ABERTO = `p.VALOR_PAGO = 0 AND (p.DATA_PGTO IS NULL OR p.DATA_PGTO = '0000-00-00') AND p.PROVISAO <> 'S' AND IFNULL(p.AGRUP_DESTINO, 0) = 0`;

/**
 * Monta o pagamento do título para o arquivo e as pendências que o impedem de ir ao banco.
 * opcoes: { conv, hoje: 'AAAA-MM-DD', hora: 'HH:MM', feriados: [...], pagarHoje: bool (incluir vencido com pagamento hoje) }
 */
function montarPagamento(l, { conv, hoje, hora, feriados = [], pagarHoje = false }) {
	const pendencias = [];
	if (l.alcada) {
		if (l.alcada !== 'AP') pendencias.push({ codigo: 'APROVACAO', mensagem: 'Aguardando a aprovação por alçada.' });
	} else if (l.liberado !== 'S') {
		pendencias.push({ codigo: 'APROVACAO', mensagem: 'Pagamento ainda não aprovado (use "Aprovar pagamento" no título).' });
	}
	const valor = b.r2((Number(l.valor) || 0) - (Number(l.desconto) || 0) + (Number(l.juros) || 0) + (Number(l.multa) || 0));
	if (!(valor > 0)) pendencias.push({ codigo: 'VALOR', mensagem: 'Título sem valor a pagar.' });

	// Data de pagamento: o vencimento (próximo dia útil quando cai em fim de semana ou feriado)
	let data = l.vencimento && du.ehDiaUtil(l.vencimento, feriados) ? l.vencimento : (l.vencimento ? du.proximoDiaUtil(l.vencimento, feriados) : '');
	if (!l.vencimento) pendencias.push({ codigo: 'DATA', mensagem: 'Título sem vencimento.' });
	else if (pagarHoje && l.vencimento <= hoje) {
		data = du.ehDiaUtil(hoje, feriados) ? hoje : du.proximoDiaUtil(hoje, feriados);
		if (data === hoje && hora > (conv.horario_corte || '14:00')) data = du.proximoDiaUtil(amanha(hoje), feriados);
	} else if (l.vencimento < hoje) {
		pendencias.push({ codigo: 'VENCIDO', mensagem: 'Vencido: inclua na remessa com pagamento hoje (o banco não aceita data passada e o atraso pode ter juros).' });
	} else if (data === hoje && hora > (conv.horario_corte || '14:00')) {
		pendencias.push({ codigo: 'CORTE', mensagem: `Vence hoje e já passou do horário de corte (${conv.horario_corte}): inclua com pagamento no próximo dia útil ou pague por outro meio.` });
	}

	const nomeForn = l.razao || l.fantasia || '';
	const docForn = dig(l.documento_titular) || dig(l.cnpj);
	const favorecido = { nome: (l.titular || nomeForn).slice(0, 30), tipoInscricao: tipoInscricao(docForn), documento: docForn };
	let forma = '';
	let pagamento = null;
	if (l.codigo_barras) {
		forma = 'BOLETO';
		let dados = null;
		try { dados = boleto.dadosDoCodigoBarras(l.codigo_barras); } catch (e) { pendencias.push({ codigo: 'BOLETO', mensagem: `Código de barras do boleto inválido: ${e.message}` }); }
		const nominal = b.r2(Number(l.boleto_valor) || (dados && dados.valor) || 0);
		if (nominal > 0 && Math.abs(nominal - b.r2(l.valor)) >= 0.01) {
			pendencias.push({ codigo: 'BOLETO_VALOR', mensagem: `O valor do boleto (R$ ${b.moeda(nominal)}) é diferente do valor do título (R$ ${b.moeda(l.valor)}): confira o boleto ou o título.` });
		}
		const benefDoc = dig(l.beneficiario_doc) || dig(l.cnpj);
		if (!documentoValido(benefDoc)) pendencias.push({ codigo: 'BENEFICIARIO', mensagem: 'Informe o CPF/CNPJ do beneficiário do boleto (o do fornecedor está vazio ou inválido).' });
		pagamento = {
			forma, favorecido,
			boleto: {
				codigoBarras: l.codigo_barras, valorNominal: nominal || valor, vencimento: (dados && dados.vencimento) || l.vencimento,
				desconto: b.r2(Math.max(0, (nominal || valor) - valor)), acrescimo: b.r2(Math.max(0, valor - (nominal || valor))),
				beneficiario: { tipoInscricao: tipoInscricao(benefDoc), documento: benefDoc, nome: (l.beneficiario_nome || nomeForn).slice(0, 40) },
			},
		};
	} else if (l.chave_pix) {
		forma = 'PIX';
		const tipo = l.pix_tipo || inferirTipoPix(l.chave_pix);
		if (!tipo) pendencias.push({ codigo: 'PIX_TIPO', mensagem: 'Informe o tipo da chave PIX no cadastro do fornecedor (telefone, e-mail, CPF/CNPJ ou aleatória).' });
		const chave = tipo ? chavePixNormalizada(tipo, l.chave_pix) : txt(l.chave_pix);
		const fav = { ...favorecido, pixTipo: tipo || '', pixChave: chave };
		if (tipo === 'CPF_CNPJ') { fav.documento = dig(chave); fav.tipoInscricao = tipoInscricao(chave); }
		pagamento = { forma, favorecido: fav };
	} else if (dig(l.banco) && dig(l.conta)) {
		const bancoNum = dig(l.banco).slice(0, 3);
		const ag = agenciaBancaria.agencia(l.agencia, bancoNum);
		const cc = du.separarDv(l.conta);
		if (conv.canal === 'API') forma = sicoob.formaDaConta(bancoNum, l.tipo_conta || 'CC');
		else forma = bancoNum === '748' && cc.numero.length <= 6 ? 'CREDITO' : 'TED';
		if (!ag.numero) pendencias.push({ codigo: 'CONTA', mensagem: 'Agência do fornecedor vazia no cadastro.' });
		if (!cc.dv) pendencias.push({ codigo: 'CONTA', mensagem: 'Informe o dígito da conta do fornecedor depois do "-" (ex.: 12345-6).' });
		pagamento = { forma, favorecido: { ...favorecido, banco: bancoNum, agencia: ag.numero, agenciaDv: ag.dv, conta: cc.numero, contaDv: cc.dv, ispb: l.ispb, tipoConta: l.tipo_conta || 'CC' } };
	} else {
		pendencias.push({ codigo: 'SEM_DADOS', mensagem: 'Sem boleto no título e sem chave PIX ou conta no cadastro do fornecedor.' });
	}
	if (forma && forma !== 'BOLETO') {
		if (!favorecido.nome) pendencias.push({ codigo: 'FAVORECIDO', mensagem: 'Fornecedor sem razão social.' });
		if (!documentoValido(pagamento.favorecido.documento)) pendencias.push({ codigo: 'FAVORECIDO', mensagem: 'CPF/CNPJ do fornecedor (ou do titular da conta) vazio ou inválido.' });
	}
	if (pagamento) Object.assign(pagamento, { data, valor });
	return { forma, data, valor, pendencias, pagamento };
}

/** Confere o pagamento pelo próprio gerador (as regras do manual): devolve a lista de problemas. */
function problemasDoGerador(pagamento, empresa, conv) {
	if (conv.canal === 'API') return sicoob.problemas(pagamento);
	try {
		cnab.gerarRemessa({
			empresa, nsa: 1, dataGeracao: new Date(), sequenciaDia: 0, versaoArquivo: conv.versao_arquivo, versaoLote: conv.versao_lote,
			finalidadeTed: conv.finalidade_ted, pagamentos: [{ ...pagamento, seuNumero: 'VALIDACAO' }],
		});
		return [];
	} catch (e) {
		if (e instanceof cnab.ErroCnab) return (e.problemas || []).map((p) => ({ codigo: 'LAYOUT', mensagem: p.mensagem }));
		return [{ codigo: 'LAYOUT', mensagem: e.message }];
	}
}

/**
 * Títulos dos tipos ligados aos convênios, em aberto, com a forma, a data, o valor e as pendências.
 * filtros: { convenio, situacao: 'enviar'|'pendentes'|'enviados'|'todos', texto, vencimento_de, vencimento_ate, codigos, condicaoFilial }
 */
async function titulos(filtros = {}, t = null) {
	const where = [SQL_ABERTO, "cv.ATIVO = 'S'"];
	const repl = {};
	if (Number(filtros.convenio)) { where.push('ct.CONVENIO_ID = :conv'); repl.conv = Number(filtros.convenio); }
	if (filtros.codigos && filtros.codigos.length) { where.push('p.CODIGO IN (:codigos)'); repl.codigos = filtros.codigos.map(Number); }
	if (b.dataValida(filtros.vencimento_de)) { where.push('p.VENCIMENTO >= :vde'); repl.vde = b.dataValida(filtros.vencimento_de); }
	if (b.dataValida(filtros.vencimento_ate)) { where.push('p.VENCIMENTO <= :vate'); repl.vate = b.dataValida(filtros.vencimento_ate); }
	if (txt(filtros.texto)) {
		where.push('(p.DOCUMENTO LIKE :txt OR f.RAZAO_SOCIAL LIKE :txt OR f.NOME_FANTASIA LIKE :txt OR p.CODIGO = :txtn)');
		repl.txt = `%${txt(filtros.texto)}%`; repl.txtn = Number(dig(filtros.texto)) || -1;
	}
	if (filtros.situacao === 'enviados') where.push("IFNULL(pt.SITUACAO, 'NE') IN ('RE', 'AG')");
	else if (filtros.situacao !== 'todos') where.push("IFNULL(pt.SITUACAO, 'NE') IN ('NE', 'ER', 'CA')");
	const linhas = await b.consultar(`${SQL_TITULOS(await convenioApi.instalada(t))} WHERE ${where.join(' AND ')} ${filtros.condicaoFilial || ''}
		ORDER BY p.VENCIMENTO, p.CODIGO LIMIT ${LIMITE_TITULOS}`, repl, t);
	const convs = new Map((await listarConvenios(t)).map((c) => [c.id, c]));
	const a = b.agora();
	const hora = a.hora.slice(0, 5);
	const cacheFeriados = new Map();
	const cacheEmpresa = new Map();
	const saida = [];
	for (const l of linhas) {
		const conv = convs.get(Number(l.convenio_id));
		if (!cacheFeriados.has(l.filial)) cacheFeriados.set(l.filial, await feriadosExtras(l.filial, t));
		const m = montarPagamento(l, { conv, hoje: a.data, hora, feriados: cacheFeriados.get(l.filial), pagarHoje: filtros.pagarHoje && (filtros.codigos || []).map(Number).includes(Number(l.codigo)) });
		if (m.pagamento && !m.pendencias.length && filtros.validar !== false) {
			if (!cacheEmpresa.has(conv.id)) cacheEmpresa.set(conv.id, await empresaDoConvenio(conv, t).catch((e) => ({ erro: e.message })));
			const emp = cacheEmpresa.get(conv.id);
			if (emp.erro) m.pendencias.push({ codigo: 'CONVENIO', mensagem: emp.erro });
			else m.pendencias.push(...problemasDoGerador(m.pagamento, emp.dados, conv));
		}
		saida.push({
			codigo: l.codigo, filial: l.filial, documento: l.documento, parcela: l.parcela, fornecedor: l.fornecedor, fornecedor_nome: l.fantasia || l.razao || '',
			fornecedor_razao: l.razao || '', valor: m.valor, vencimento: l.vencimento, data_pagamento: m.data, tipo_pagamento: l.tipo_pagamento,
			tipo_pagamento_nome: l.tipo_pagamento_nome, convenio_id: Number(l.convenio_id), conta_nome: conv ? conv.conta_nome : '',
			forma: m.forma, forma_nome: FORMAS[m.forma] || '', situacao: l.situacao, situacao_nome: nomeSituacao(l.situacao, l.andamento), andamento: l.andamento || '', canal: conv ? conv.canal : '', item_id: Number(l.item_id) || 0,
			motivo: l.motivo, cancelar: l.cancelar, data_agendada: l.data_agendada, tem_boleto: !!l.codigo_barras,
			pendencias: m.pendencias, pronto: !m.pendencias.length, _pagamento: m.pagamento,
		});
	}
	if (filtros.situacao === 'pendentes') return saida.filter((x) => !x.pronto);
	if (filtros.situacao === 'prontos') return saida.filter((x) => x.pronto);
	return saida;
}

const semInterno = (x) => { const { _pagamento, ...resto } = x; return resto; };

// ---------- remessas ----------

async function sequenciaDoDia(convenioId, dia, t) {
	const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM ${FIN()}.pagamento_remessa WHERE CONVENIO_ID = :c AND DATE(GERADA_EM) = :d AND SITUACAO <> 'D'`, { c: convenioId, d: dia }, t);
	return Number(r.n) || 0;
}

async function usuariosRemessa(t = null) {
	const linhas = await b.consultar(`SELECT DISTINCT p.VENDEDOR AS usuario FROM ${PRI()}.permissoes p JOIN ${PUB()}.cad_vend v ON v.CODIGO = p.VENDEDOR
		WHERE p.OPCOES IN ('1024.02', '1024.03') AND v.ATIVO = 'S' AND IFNULL(v.BLOQUEADO, 'N') <> 'S'`, {}, t).catch(() => []);
	return [...new Set(linhas.map((l) => Number(l.usuario)).filter((x) => x > 0))];
}

async function avisar(usuarios, dados) {
	for (const u of usuarios) await notificacao.criar(u, { tipo: 'REMESSA_PAGAMENTO', link: 'financial/payment_remittance', ...dados }).catch(() => {});
}

/** Grava a remessa (arquivo + itens) e marca os títulos como enviados ao banco. */
async function gravarRemessa(t, { conv, tipo, pagamentos, usuario, titulosDe }) {
	const a = b.agora();
	const empresa = await empresaDoConvenio(conv, t);
	const nsa = conv.nsa + 1;
	const seq = await sequenciaDoDia(conv.id, a.data, t);
	const gerado = conv.canal === 'API' ? { nomeArquivo: `${PREFIXO_API}${String(nsa).padStart(6, '0')}`, conteudo: '', itens: [], lotes: 0 } : cnab.gerarRemessa({
		empresa: empresa.dados, nsa, dataGeracao: new Date(), sequenciaDia: seq, versaoArquivo: conv.versao_arquivo, versaoLote: conv.versao_lote,
		finalidadeTed: conv.finalidade_ted, cancelamento: tipo === 'C', pagamentos,
	});
	const total = b.r2(pagamentos.reduce((s, p) => s + (Number(p.valor) || 0), 0));
	const situacao = tipo === 'I' && conv.liberacao === 'A' ? 'L' : 'G';
	const agora = `${a.data} ${a.hora}`;
	// A remessa descartada devolve o número do arquivo ao convênio: cede o lugar na chave única (convênio + NSA)
	await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET NSA = -ID WHERE CONVENIO_ID = :c AND NSA = :nsa AND SITUACAO = 'D'`, { c: conv.id, nsa }, t);
	const remessaId = await b.inserir(`INSERT INTO ${FIN()}.pagamento_remessa (CONVENIO_ID, NSA, NOME_ARQUIVO, TIPO, SITUACAO, QTD, VALOR, ARQUIVO, HASH, GERADA_EM, GERADA_POR,
			LIBERADA_EM, LIBERADA_POR) VALUES (:c, :nsa, :nome, :tipo, :sit, :qtd, :valor, :arq, :hash, :agora, :u, :lib, :ulib)`, {
		c: conv.id, nsa, nome: gerado.nomeArquivo, tipo, sit: situacao, qtd: pagamentos.length, valor: total, arq: gerado.conteudo,
		hash: gerado.conteudo ? crypto.createHash('sha256').update(gerado.conteudo).digest('hex') : '', agora, u: Number(usuario) || 0,
		lib: situacao === 'L' ? agora : null, ulib: situacao === 'L' ? Number(usuario) || 0 : 0,
	}, t);
	const lotes = new Map(gerado.itens.map((i) => [i.seuNumero, i.lote]));
	for (const p of pagamentos) {
		const pagarId = titulosDe.get(p.seuNumero);
		const itemId = await b.inserir(`INSERT INTO ${FIN()}.pagamento_remessa_item (REMESSA_ID, PAGAR_ID, MOVIMENTO, FORMA, LOTE, SEU_NUMERO, DATA_PAGAMENTO, VALOR, FAVORECIDO, DADOS, SITUACAO, ATUALIZADO_EM)
			VALUES (:r, :p, :mov, :forma, :lote, :seu, :data, :valor, :fav, :dados, 'EN', :agora)`, {
			r: remessaId, p: pagarId, mov: tipo, forma: p.forma, lote: lotes.get(p.seuNumero) || 0, seu: p.seuNumero, data: p.data, valor: b.r2(p.valor),
			fav: String((p.favorecido && p.favorecido.nome) || (p.boleto && p.boleto.beneficiario && p.boleto.beneficiario.nome) || '').slice(0, 100),
			dados: JSON.stringify(p), agora,
		}, t);
		if (tipo === 'I') {
			await b.executar(`INSERT INTO ${FIN()}.pagamento_titulo (PAGAR_ID, FORMA, SITUACAO, MOTIVO, CANCELAR, ITEM_ID, DATA_AGENDADA, ATUALIZADO_EM, ATUALIZADO_POR)
				VALUES (:p, :forma, 'RE', '', 'N', :item, :data, :agora, :u)
				ON DUPLICATE KEY UPDATE FORMA = VALUES(FORMA), SITUACAO = 'RE', MOTIVO = '', CANCELAR = 'N', ITEM_ID = VALUES(ITEM_ID), DATA_AGENDADA = VALUES(DATA_AGENDADA),
				ATUALIZADO_EM = VALUES(ATUALIZADO_EM), ATUALIZADO_POR = VALUES(ATUALIZADO_POR)`, { p: pagarId, forma: p.forma, item: itemId, data: p.data, agora, u: Number(usuario) || 0 }, t);
		} else {
			await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET CANCELAR = 'S', MOTIVO = 'Cancelamento gerado (aguardando envio ao banco)', ATUALIZADO_EM = :agora, ATUALIZADO_POR = :u WHERE PAGAR_ID = :p`,
				{ p: pagarId, agora, u: Number(usuario) || 0 }, t);
		}
	}
	await b.executar(`UPDATE ${FIN()}.pagamento_convenio SET NSA = :nsa WHERE ID = :c`, { nsa, c: conv.id }, t);
	return { id: remessaId, nsa, nome_arquivo: gerado.nomeArquivo, tipo, situacao, qtd: pagamentos.length, valor: total, lotes: gerado.lotes, canal_api: conv.canal === 'API' };
}

/**
 * Gera a remessa de inclusão de um convênio.
 * Manual (codigos informados): todos têm de estar prontos (422 com as pendências de cada um); pagarHoje inclui
 * vencidos com pagamento hoje. Automática (sem codigos): leva os prontos e deixa os pendentes.
 * Devolve { remessa, ignorados } ou { remessa: null } sem título pronto.
 */
async function gerar({ convenio, codigos = null, pagarHoje = false, usuario = 0, condicaoFilial = '' }) {
	return b.emTransacao(null, async (t) => {
		const conv = await lerConvenio(convenio, t, { travar: true });
		if (!conv) throw new ErroRemessa(404, 'Convênio não encontrado.');
		if (conv.ativo !== 'S') throw new ErroRemessa(409, 'O convênio está inativo.');
		const manual = Array.isArray(codigos) && codigos.length > 0;
		const lista = await titulos({ convenio: conv.id, codigos: manual ? codigos : null, pagarHoje, condicaoFilial, situacao: 'enviar' }, t);
		if (manual) {
			const achados = new Set(lista.map((x) => Number(x.codigo)));
			const fora = codigos.map(Number).filter((c) => !achados.has(c));
			const pendentes = lista.filter((x) => !x.pronto);
			if (fora.length || pendentes.length) {
				const erros = [
					...fora.map((c) => `Título ${c}: não está disponível para envio (já enviado, baixado, de outro convênio ou de empresa não liberada).`),
					...pendentes.map((x) => `Título ${x.codigo} (${x.fornecedor_nome}): ${x.pendencias.map((p) => p.mensagem).join(' ')}`),
				];
				throw new ErroRemessa(422, `Nenhum título foi enviado. Corrija ou desmarque:<br>${erros.join('<br>')}`, { erros, codigos: [...fora, ...pendentes.map((x) => x.codigo)] });
			}
		}
		// Pela API o envio não passa por mais ninguém: a rotina não repete sozinha o que o banco recusou ou o usuário cancelou
		const prontos = lista.filter((x) => x.pronto && (manual || conv.canal !== 'API' || x.situacao === 'NE'));
		if (!prontos.length) return { remessa: null, ignorados: lista.length };
		const titulosDe = new Map();
		const pagamentos = prontos.map((x) => {
			const seuNumero = `P${x.codigo}N${conv.nsa + 1}`.slice(0, 20);
			titulosDe.set(seuNumero, x.codigo);
			return { ...x._pagamento, seuNumero, mensagem: `Doc ${x.documento || x.codigo}`.slice(0, 40) };
		});
		const remessa = await gravarRemessa(t, { conv, tipo: 'I', pagamentos, usuario, titulosDe });
		return { remessa, ignorados: lista.length - prontos.length, titulos: prontos.map((x) => x.codigo) };
	});
}

const SQL_REMESSA = (extras = '') => `SELECT r.ID AS id, r.CONVENIO_ID AS convenio_id, GREATEST(r.NSA, 0) AS nsa, r.NOME_ARQUIVO AS nome_arquivo, r.TIPO AS tipo, r.SITUACAO AS situacao,
		r.QTD AS qtd, r.VALOR AS valor, DATE_FORMAT(r.GERADA_EM, '%Y-%m-%d %H:%i:%s') AS gerada_em, r.GERADA_POR AS gerada_por,
		DATE_FORMAT(r.LIBERADA_EM, '%Y-%m-%d %H:%i:%s') AS liberada_em, r.LIBERADA_POR AS liberada_por,
		DATE_FORMAT(r.ENVIADA_EM, '%Y-%m-%d %H:%i:%s') AS enviada_em, r.ENVIADA_POR AS enviada_por, r.OBSERVACAO AS observacao,
		TRIM(m.NOME) AS conta_nome, m.FILIAL AS filial, c.CONVENIO AS convenio,
		TRIM(vg.APELIDO) AS gerada_por_nome, TRIM(vl.APELIDO) AS liberada_por_nome, TRIM(ve.APELIDO) AS enviada_por_nome,
		(SELECT COUNT(*) FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID AND i.SITUACAO = 'AG') AS agendados,
		(SELECT COUNT(*) FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID AND i.SITUACAO = 'PG') AS pagos,
		(SELECT COUNT(*) FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID AND i.SITUACAO = 'ER') AS recusados,
		(SELECT COUNT(*) FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID AND i.SITUACAO = 'CA') AS cancelados
		${extras}
	FROM ${FIN()}.pagamento_remessa r
	JOIN ${FIN()}.pagamento_convenio c ON c.ID = r.CONVENIO_ID
	LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = c.CONTA_ID
	LEFT JOIN ${PUB()}.cad_vend vg ON vg.CODIGO = r.GERADA_POR
	LEFT JOIN ${PUB()}.cad_vend vl ON vl.CODIGO = r.LIBERADA_POR
	LEFT JOIN ${PUB()}.cad_vend ve ON ve.CODIGO = r.ENVIADA_POR`;

const remessaDe = (r) => (r ? {
	...r, canal_api: String(r.nome_arquivo || '').startsWith(PREFIXO_API), valor: b.r2(r.valor), situacao_nome: SITUACOES_REMESSA[r.situacao] || r.situacao, tipo_nome: r.tipo === 'C' ? 'Cancelamento' : 'Pagamentos',
	agendados: Number(r.agendados) || 0, pagos: Number(r.pagos) || 0, recusados: Number(r.recusados) || 0, cancelados: Number(r.cancelados) || 0,
	gerada_por_nome: r.gerada_por_nome || (Number(r.gerada_por) ? '' : 'Rotina automática'),
} : null);

const ORDENS_REMESSA = { id: 'r.ID', gerada_em: 'r.GERADA_EM', nsa: 'r.NSA', conta_nome: 'm.NOME', situacao: 'r.SITUACAO', qtd: 'r.QTD', valor: 'r.VALOR', tipo: 'r.TIPO' };

/**
 * Listagem das remessas: { linhas, total }. filtros: { texto, situacao, tipo, convenio, gerada_de, gerada_ate, offset, limit, ordem,
 * direcao, condicaoFilial (m.FILIAL), ids, avancadoSql (filtro avançado compilado), extras: [{ chave, sql }] (colunas escolhidas), somenteTotal }
 */
async function listarRemessas(filtros = {}) {
	const where = ['1 = 1'];
	const repl = {};
	if (filtros.situacao && SITUACOES_REMESSA[filtros.situacao]) { where.push('r.SITUACAO = :sit'); repl.sit = filtros.situacao; }
	else if (filtros.situacao !== 'todas') where.push("r.SITUACAO <> 'D'");
	if (['I', 'C'].includes(filtros.tipo)) { where.push('r.TIPO = :tipo'); repl.tipo = filtros.tipo; }
	if (Number(filtros.convenio)) { where.push('r.CONVENIO_ID = :conv'); repl.conv = Number(filtros.convenio); }
	if (b.dataValida(filtros.gerada_de)) { where.push('r.GERADA_EM >= :gde'); repl.gde = b.dataValida(filtros.gerada_de); }
	if (b.dataValida(filtros.gerada_ate)) { where.push('r.GERADA_EM < DATE_ADD(:gate, INTERVAL 1 DAY)'); repl.gate = b.dataValida(filtros.gerada_ate); }
	if (Array.isArray(filtros.ids) && filtros.ids.length) { where.push('r.ID IN (:ids)'); repl.ids = filtros.ids.map(Number); }
	if (txt(filtros.texto)) {
		where.push(`(r.NOME_ARQUIVO LIKE :txt OR r.NSA = :txtn OR r.ID = :txtn OR m.NOME LIKE :txt
			OR EXISTS (SELECT 1 FROM ${FIN()}.pagamento_remessa_item i WHERE i.REMESSA_ID = r.ID AND (i.PAGAR_ID = :txtn OR i.FAVORECIDO LIKE :txt)))`);
		repl.txt = `%${txt(filtros.texto)}%`; repl.txtn = Number(dig(filtros.texto)) || -1;
	}
	if (filtros.avancadoSql) where.push(`(${filtros.avancadoSql})`);
	const cond = `${where.join(' AND ')} ${filtros.condicaoFilial || ''}`;
	const extras = (filtros.extras || []).map((c) => `, ${c.sql} AS col_${c.chave}`).join('');
	const ordem = ORDENS_REMESSA[filtros.ordem] || ((filtros.extras || []).some((c) => c.chave === filtros.ordem) ? `col_${filtros.ordem}` : 'r.GERADA_EM');
	const direcao = String(filtros.direcao).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${FIN()}.pagamento_remessa r JOIN ${FIN()}.pagamento_convenio c ON c.ID = r.CONVENIO_ID
		LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = c.CONTA_ID WHERE ${cond}`, repl);
	if (filtros.somenteTotal) return { linhas: [], total: Number(tot.n) || 0 };
	const limit = Math.min(Math.max(Number(filtros.limit) || 25, 1), 100000);
	const offset = Math.max(Number(filtros.offset) || 0, 0);
	const linhas = await b.consultar(`${SQL_REMESSA(extras)} WHERE ${cond} ORDER BY ${ordem} ${direcao}, r.ID DESC LIMIT ${offset}, ${limit}`, repl);
	return { linhas: linhas.map(remessaDe), total: Number(tot.n) || 0 };
}

async function lerRemessa(id, t = null, { travar = false, conteudo = false } = {}) {
	const [r] = await b.consultar(`${SQL_REMESSA()} WHERE r.ID = :id`, { id: Number(id) || 0 }, t);
	if (!r) return null;
	if (travar) await b.consultar(`SELECT ID FROM ${FIN()}.pagamento_remessa WHERE ID = :id FOR UPDATE`, { id: r.id }, t);
	const rem = remessaDe(r);
	if (conteudo) {
		const [a] = await b.consultar(`SELECT ARQUIVO AS arquivo FROM ${FIN()}.pagamento_remessa WHERE ID = :id`, { id: r.id }, t);
		rem.arquivo = a ? String(a.arquivo || '') : '';
	}
	return rem;
}

/** Remessa de um pagamento (para conferir a empresa liberada): [id] ou []. */
async function remessaDoItem(itemId) {
	return (await b.consultar(`SELECT REMESSA_ID AS r FROM ${FIN()}.pagamento_remessa_item WHERE ID = :id`, { id: Number(itemId) || 0 })).map((l) => l.r);
}

/** Canal do envio atual de cada título: Map código → 'API' | 'ARQUIVO'. */
async function canaisDosTitulos(codigos) {
	const linhas = await b.consultar(`SELECT pt.PAGAR_ID AS codigo, r.NOME_ARQUIVO AS nome FROM ${FIN()}.pagamento_titulo pt JOIN ${FIN()}.pagamento_remessa_item i ON i.ID = pt.ITEM_ID
		JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID WHERE pt.PAGAR_ID IN (:codigos)`, { codigos: codigos.map(Number) });
	return new Map(linhas.map((l) => [Number(l.codigo), String(l.nome).startsWith(PREFIXO_API) ? 'API' : 'ARQUIVO']));
}

async function itensDaRemessa(id, t = null) {
	const api = await convenioApi.instalada(t);
	const linhas = await b.consultar(`SELECT ${api ? `IF(pt.ITEM_ID = i.ID, ${sqlAndamento()}, '')` : "''"} AS andamento, i.ID AS id, i.PAGAR_ID AS codigo, i.MOVIMENTO AS movimento, i.FORMA AS forma, i.LOTE AS lote, i.SEU_NUMERO AS seu_numero,
			DATE_FORMAT(i.DATA_PAGAMENTO, '%Y-%m-%d') AS data_pagamento, i.VALOR AS valor, i.FAVORECIDO AS favorecido, i.SITUACAO AS situacao,
			i.OCORRENCIAS AS ocorrencias, i.MENSAGEM AS mensagem, i.AUTENTICACAO AS autenticacao, i.PROTOCOLO AS protocolo,
			DATE_FORMAT(i.DATA_REAL, '%Y-%m-%d') AS data_real, i.VALOR_REAL AS valor_real, TRIM(p.DOCUMENTO) AS documento, p.FILIAL AS filial,
			DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, TRIM(f.NOME_FANTASIA) AS fantasia, TRIM(f.RAZAO_SOCIAL) AS razao
		FROM ${FIN()}.pagamento_remessa_item i LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = i.PAGAR_ID LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		${api ? `LEFT JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID LEFT JOIN ${FIN()}.pagamento_titulo pt ON pt.PAGAR_ID = i.PAGAR_ID` : ''}
		WHERE i.REMESSA_ID = :id ORDER BY i.LOTE, i.ID`, { id: Number(id) || 0 }, t);
	return linhas.map((i) => ({
		...i, valor: b.r2(i.valor), valor_real: b.r2(i.valor_real), forma_nome: FORMAS[i.forma] || i.forma, situacao_nome: ANDAMENTOS[i.andamento] || SITUACOES_ITEM[i.situacao] || i.situacao, andamento: i.andamento || '',
		fornecedor_nome: i.fantasia || i.razao || i.favorecido,
	}));
}

/** Títulos da remessa que mudaram depois de gerada (alterados, baixados ou sem autorização): impedem liberar/baixar. */
async function conferirTitulosDaRemessa(rem, t) {
	if (rem.tipo !== 'I') return;
	const linhas = await b.consultar(`SELECT i.PAGAR_ID AS codigo, i.VALOR AS valor_item, DATE_FORMAT(i.DATA_PAGAMENTO, '%Y-%m-%d') AS data_item,
			p.CODIGO AS existe, p.VALOR_PAGO AS valor_pago, IFNULL(pt.CANCELAR, 'N') AS cancelar, IFNULL(pt.ITEM_ID, 0) AS item_atual, i.ID AS item
		FROM ${FIN()}.pagamento_remessa_item i LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = i.PAGAR_ID LEFT JOIN ${FIN()}.pagamento_titulo pt ON pt.PAGAR_ID = i.PAGAR_ID
		WHERE i.REMESSA_ID = :id`, { id: rem.id }, t);
	const problemas = linhas.filter((l) => !l.existe || Number(l.valor_pago) > 0 || l.cancelar === 'S' || Number(l.item_atual) !== Number(l.item)).map((l) => l.codigo);
	if (problemas.length) {
		throw new ErroRemessa(409, `Título(s) ${problemas.join(', ')} foram alterados, baixados ou tiveram a aprovação desfeita depois de gerada a remessa: descarte esta remessa e gere de novo.`, { codigos: problemas });
	}
}

async function liberar(id, usuario) {
	return b.emTransacao(null, async (t) => {
		const rem = await lerRemessa(id, t, { travar: true });
		if (!rem) throw new ErroRemessa(404, 'Remessa não encontrada.');
		if (rem.situacao !== 'G') throw new ErroRemessa(409, `A remessa está "${rem.situacao_nome}": só a que aguarda liberação pode ser liberada.`);
		await conferirTitulosDaRemessa(rem, t);
		await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET SITUACAO = 'L', LIBERADA_EM = :agora, LIBERADA_POR = :u WHERE ID = :id`, { id: rem.id, agora: agoraTexto(), u: Number(usuario) || 0 }, t);
		return { antes: rem, depois: await lerRemessa(rem.id, t) };
	});
}

/** Arquivo para enviar ao banco: a primeira baixa marca a remessa como enviada. */
async function arquivo(id, usuario) {
	return b.emTransacao(null, async (t) => {
		const rem = await lerRemessa(id, t, { travar: true, conteudo: true });
		if (!rem) throw new ErroRemessa(404, 'Remessa não encontrada.');
		if (rem.canal_api) throw new ErroRemessa(409, 'Esta remessa vai pela API do banco: não há arquivo para baixar.');
		if (rem.situacao === 'G') throw new ErroRemessa(409, 'A remessa ainda aguarda liberação: libere o lote antes de baixar o arquivo.');
		if (rem.situacao === 'D') throw new ErroRemessa(409, 'A remessa foi descartada.');
		if (rem.situacao === 'L') {
			await conferirTitulosDaRemessa(rem, t);
			await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET SITUACAO = 'E', ENVIADA_EM = :agora, ENVIADA_POR = :u WHERE ID = :id`, { id: rem.id, agora: agoraTexto(), u: Number(usuario) || 0 }, t);
			// Cancelamento: o motivo do título só diz "enviado" quando o arquivo sai para o banco
			await b.executar(`UPDATE ${FIN()}.pagamento_titulo pt JOIN ${FIN()}.pagamento_remessa_item i ON i.PAGAR_ID = pt.PAGAR_ID AND i.REMESSA_ID = :id AND i.MOVIMENTO = 'C'
				SET pt.MOTIVO = 'Cancelamento enviado ao banco' WHERE pt.CANCELAR = 'S'`, { id: rem.id }, t);
		}
		return { nome: rem.nome_arquivo, conteudo: rem.arquivo, primeira: rem.situacao === 'L', remessa: rem };
	});
}

/** Descarta a remessa ainda não enviada (só a mais recente do convênio, para não pular o NSA): os títulos voltam a "não enviado". */
async function descartar(id, usuario, motivo = '') {
	return b.emTransacao(null, async (t) => {
		const rem = await lerRemessa(id, t, { travar: true });
		if (!rem) throw new ErroRemessa(404, 'Remessa não encontrada.');
		if (!['G', 'L'].includes(rem.situacao)) {
			throw new ErroRemessa(409, rem.situacao === 'D' ? 'A remessa já foi descartada.' : 'A remessa já foi enviada ao banco: para desistir dos pagamentos, use "Cancelar envio" nos títulos.');
		}
		const conv = await lerConvenio(rem.convenio_id, t, { travar: true });
		// O número só importa no arquivo do banco; na API é apenas a contagem das remessas
		if (!rem.canal_api && conv.nsa !== rem.nsa) throw new ErroRemessa(409, `Há remessa mais nova neste convênio (arquivo ${conv.nsa}): descarte-a antes, para a numeração dos arquivos não pular.`);
		const itens = await b.consultar(`SELECT ID AS id, PAGAR_ID AS codigo, MOVIMENTO AS movimento FROM ${FIN()}.pagamento_remessa_item WHERE REMESSA_ID = :id`, { id: rem.id }, t);
		const agora = agoraTexto();
		for (const i of itens) {
			if (i.movimento === 'I') {
				await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'NE', MOTIVO = 'Remessa descartada', ITEM_ID = 0, DATA_AGENDADA = NULL, ATUALIZADO_EM = :agora, ATUALIZADO_POR = :u
					WHERE PAGAR_ID = :p AND ITEM_ID = :item`, { p: i.codigo, item: i.id, agora, u: Number(usuario) || 0 }, t);
			} else {
				await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET MOTIVO = 'Remessa de cancelamento descartada', ATUALIZADO_EM = :agora, ATUALIZADO_POR = :u
					WHERE PAGAR_ID = :p AND CANCELAR = 'S'`, { p: i.codigo, agora, u: Number(usuario) || 0 }, t);
			}
		}
		await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET SITUACAO = 'CA', MENSAGEM = 'Remessa descartada', ATUALIZADO_EM = :agora WHERE REMESSA_ID = :id`, { id: rem.id, agora }, t);
		await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET SITUACAO = 'D', OBSERVACAO = :obs WHERE ID = :id`, { id: rem.id, obs: txt(motivo).slice(0, 255) || 'Descartada' }, t);
		if (!rem.canal_api) await b.executar(`UPDATE ${FIN()}.pagamento_convenio SET NSA = NSA - 1 WHERE ID = :c AND NSA = :nsa`, { c: conv.id, nsa: rem.nsa }, t);
		return { antes: rem, depois: await lerRemessa(rem.id, t), titulos: itens.map((i) => i.codigo) };
	});
}

/**
 * Cancela no banco o pagamento já enviado (remessa de cancelamento, 999). codigos: títulos (opcional; sem eles, os
 * marcados para cancelamento pelo gatilho). Título em remessa ainda não enviada: 409 (descarte a remessa).
 */
async function cancelarEnvio({ convenio = 0, codigos = null, usuario = 0, condicaoFilial = '' }) {
	return b.emTransacao(null, async (t) => {
		// Remessas da API são canceladas direto no banco (envio_api.js cancelar)
		const where = ["pt.SITUACAO IN ('RE', 'AG')", "r.SITUACAO IN ('E', 'R')", "i.MOVIMENTO = 'I'", `r.NOME_ARQUIVO NOT LIKE '${PREFIXO_API}%'`];
		const repl = {};
		const manual = Array.isArray(codigos) && codigos.length > 0;
		if (manual) { where.push('pt.PAGAR_ID IN (:codigos)'); repl.codigos = codigos.map(Number); } else where.push("pt.CANCELAR = 'S'");
		if (Number(convenio)) { where.push('r.CONVENIO_ID = :conv'); repl.conv = Number(convenio); }
		const linhas = await b.consultar(`SELECT pt.PAGAR_ID AS codigo, pt.CANCELAR AS cancelar, i.ID AS item, i.SEU_NUMERO AS seu, i.DADOS AS dados, r.CONVENIO_ID AS convenio,
				(SELECT COUNT(*) FROM ${FIN()}.pagamento_remessa_item c JOIN ${FIN()}.pagamento_remessa rc ON rc.ID = c.REMESSA_ID
				  WHERE c.SEU_NUMERO = i.SEU_NUMERO AND c.MOVIMENTO = 'C' AND c.SITUACAO IN ('EN', 'AG') AND rc.SITUACAO <> 'D') AS ja_pedido
			FROM ${FIN()}.pagamento_titulo pt JOIN ${FIN()}.pagamento_remessa_item i ON i.ID = pt.ITEM_ID JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID
			LEFT JOIN ${FIN()}.ct_pagar p ON p.CODIGO = pt.PAGAR_ID
			WHERE ${where.join(' AND ')} ${condicaoFilial}`, repl, t);
		if (manual) {
			const achados = new Set(linhas.map((l) => Number(l.codigo)));
			const fora = codigos.map(Number).filter((c) => !achados.has(c));
			if (fora.length) {
				const [emAberto] = await b.consultar(`SELECT GROUP_CONCAT(pt.PAGAR_ID) AS c FROM ${FIN()}.pagamento_titulo pt JOIN ${FIN()}.pagamento_remessa_item i ON i.ID = pt.ITEM_ID
					JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID WHERE pt.PAGAR_ID IN (:fora) AND r.SITUACAO IN ('G', 'L')`, { fora }, t);
				const naoEnviadas = String((emAberto && emAberto.c) || '').split(',').filter(Boolean);
				throw new ErroRemessa(409, `Nada foi cancelado. ${naoEnviadas.length ? `Título(s) ${naoEnviadas.join(', ')} estão em remessa ainda não enviada: descarte a remessa. ` : ''}`
					+ `${fora.filter((c) => !naoEnviadas.includes(String(c))).length ? `Título(s) ${fora.filter((c) => !naoEnviadas.includes(String(c))).join(', ')} não estão agendados no banco.` : ''}`, { codigos: fora });
			}
		}
		const pedidos = linhas.filter((l) => !Number(l.ja_pedido));
		const porConvenio = new Map();
		for (const l of pedidos) { if (!porConvenio.has(l.convenio)) porConvenio.set(l.convenio, []); porConvenio.get(l.convenio).push(l); }
		const remessas = [];
		for (const [convId, itens] of porConvenio) {
			const conv = await lerConvenio(convId, t, { travar: true });
			const titulosDe = new Map();
			const pagamentos = itens.map((l) => { titulosDe.set(l.seu, l.codigo); return JSON.parse(l.dados); });
			remessas.push(await gravarRemessa(t, { conv, tipo: 'C', pagamentos, usuario, titulosDe }));
		}
		return { remessas, titulos: pedidos.map((l) => l.codigo), ja_pedidos: linhas.filter((l) => Number(l.ja_pedido)).map((l) => l.codigo) };
	});
}

// ---------- retorno ----------

/**
 * Aplica no título o que o banco respondeu sobre o pagamento (retorno do arquivo ou consulta pela API): agendado, pago
 * (com a baixa pelo serviço único), cancelado ou recusado. Use dentro de comTravaCodBaixa e da transação de quem chama.
 * it: { situacao, data, dataReal, valorReal, autenticacao }; acumula em `resumo`.
 */
async function aplicarSituacao(t, { conv, item, it, ref, resumo, agora }) {
	const mensagem = ref.mensagem;
	const [pt] = await b.consultar(`SELECT ITEM_ID AS item FROM ${FIN()}.pagamento_titulo WHERE PAGAR_ID = :p`, { p: item.codigo }, t);
	const atual = pt && Number(pt.item) === Number(item.id);
	if (it.situacao === 'AG') {
		resumo.agendados.push(ref);
		if (atual) await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'AG', MOTIVO = '', DATA_AGENDADA = :d, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p AND SITUACAO IN ('RE', 'AG')`,
			{ p: item.codigo, d: b.dataValida(it.data) || null, agora }, t);
	} else if (it.situacao === 'PG') {
		try {
			const feito = await baixa.baixarPeloRetornoBancario(t, {
				conta: conv.conta_id, codigo: item.codigo, data: b.dataValida(it.dataReal) || b.dataValida(it.data) || b.agora().data,
				valorPago: b.r2(it.valorReal) || b.r2(item.valor), historico: `Pagamento pelo banco (remessa ${conv.convenio}/${item.remessa}) ${it.autenticacao ? `aut. ${txt(it.autenticacao).slice(0, 30)}` : ''}`.trim(),
			});
			if (feito) resumo.baixas.push(feito);
			resumo.pagos.push({ ...ref, baixado: !!feito });
			await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'PG', CANCELAR = 'N', MOTIVO = :msg, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`,
				{ p: item.codigo, msg: feito ? '' : 'Pago pelo banco; o título já estava baixado', agora }, t);
		} catch (erro) {
			resumo.erros.push({ ...ref, mensagem: `Pago pelo banco, mas a baixa falhou: ${erro.message}` });
			await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'PG', MOTIVO = :msg, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`,
				{ p: item.codigo, msg: `Pago pelo banco; baixe manualmente: ${erro.message}`.slice(0, 255), agora }, t);
		}
	} else if (it.situacao === 'CA') {
		resumo.cancelados.push(ref);
		if (atual) await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'CA', CANCELAR = 'N', MOTIVO = :msg, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`, { p: item.codigo, msg: mensagem || 'Cancelado pelo banco', agora }, t);
	} else {
		resumo.recusados.push(ref);
		if (atual) await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'ER', CANCELAR = 'N', MOTIVO = :msg, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`, { p: item.codigo, msg: mensagem || 'Recusado pelo banco', agora }, t);
	}
}

const resumoVazio = () => ({ agendados: [], pagos: [], recusados: [], cancelados: [], cancelamento_recusado: [], nao_encontrados: [], erros: [], baixas: [] });

/**
 * Importa o arquivo de retorno do banco: atualiza os pagamentos (agendado, pago, recusado, cancelado), baixa os pagos
 * pelo serviço único de baixa (na conta do convênio, data e valor reais) e devolve o resumo.
 */
async function importarRetorno({ conteudo, nome = '', usuario = 0 }) {
	const texto = String(conteudo || '');
	if (!texto.trim()) throw new ErroRemessa(422, 'Escolha o arquivo de retorno (.RET) do banco.');
	const hash = crypto.createHash('sha256').update(texto.replace(/\r/g, '')).digest('hex');
	let lido;
	try { lido = cnab.lerRetorno(texto); } catch (e) { throw new ErroRemessa(422, `O arquivo não é um retorno CNAB 240 de pagamento: ${e.message}`); }
	if (lido.tipo !== 'retorno') throw new ErroRemessa(422, 'Esse arquivo é uma remessa, não um retorno do banco.');
	return b.comTravaCodBaixa(() => b.emTransacao(null, async (t) => {
		const [dup] = await b.consultar(`SELECT ID AS id, NOME_ARQUIVO AS nome, DATE_FORMAT(IMPORTADO_EM, '%d/%m/%Y %H:%i') AS quando FROM ${FIN()}.pagamento_retorno WHERE HASH = :h`, { h: hash }, t);
		if (dup) throw new ErroRemessa(409, `Este retorno já foi importado em ${dup.quando} (${dup.nome || `retorno ${dup.id}`}): nada foi processado de novo.`);
		const [convLinha] = await b.consultar(`SELECT ID AS id FROM ${FIN()}.pagamento_convenio WHERE BANCO = :banco
			AND (UPPER(TRIM(CONVENIO)) = :conv OR (:conv REGEXP '^[0-9]+$' AND TRIM(CONVENIO) REGEXP '^[0-9]+$' AND CONVENIO + 0 = :conv + 0))
			ORDER BY ATIVO DESC LIMIT 1`,
			{ banco: String(lido.banco || '748').padStart(3, '0'), conv: codigoConvenio(lido.convenio) || '0' }, t);
		if (!convLinha) throw new ErroRemessa(422, `O retorno é do convênio ${lido.convenio}, que não está cadastrado em Configurar convênios.`);
		const conv = await lerConvenio(convLinha.id, t);
		const agora = agoraTexto();
		const retornoId = await b.inserir(`INSERT INTO ${FIN()}.pagamento_retorno (CONVENIO_ID, NOME_ARQUIVO, HASH, NSA, DATA_GERACAO, QTD_ITENS, ARQUIVO, IMPORTADO_EM, IMPORTADO_POR)
			VALUES (:c, :nome, :h, :nsa, :data, :qtd, :arq, :agora, :u)`, {
			c: conv.id, nome: txt(nome).slice(0, 100), h: hash, nsa: Number(lido.nsa) || 0, data: b.dataValida(lido.dataGeracao) || null,
			qtd: lido.itens.length, arq: texto, agora, u: Number(usuario) || 0,
		}, t);
		const resumo = resumoVazio();
		const remessasTocadas = new Set();
		for (const it of lido.itens) {
			const mov = it.movimento === 'C' ? 'C' : 'I';
			const [item] = await b.consultar(`SELECT i.ID AS id, i.PAGAR_ID AS codigo, i.REMESSA_ID AS remessa, i.SITUACAO AS situacao, i.VALOR AS valor
				FROM ${FIN()}.pagamento_remessa_item i JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID
				WHERE i.SEU_NUMERO = :seu AND i.MOVIMENTO = :mov AND r.CONVENIO_ID = :c AND r.SITUACAO <> 'D' ORDER BY i.ID DESC LIMIT 1`,
			{ seu: txt(it.seuNumero), mov, c: conv.id }, t);
			if (!item) { resumo.nao_encontrados.push({ seu_numero: it.seuNumero, valor: it.valor }); continue; }
			// Sem ocorrência (o banco não informou nada sobre o pagamento): fica como estava
			if (!it.situacao) continue;
			remessasTocadas.add(item.remessa);
			const mensagem = (it.ocorrencias || []).map((o) => `${o.codigo} - ${o.descricao}`).join('; ').slice(0, 255);
			const ref = { codigo: item.codigo, seu_numero: it.seuNumero, mensagem };
			await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET SITUACAO = :sit, OCORRENCIAS = :oc, MENSAGEM = :msg, AUTENTICACAO = :aut, PROTOCOLO = :prot,
					DATA_REAL = :dreal, VALOR_REAL = :vreal, RETORNO_ID = :ret, ATUALIZADO_EM = :agora WHERE ID = :id`, {
				id: item.id, sit: it.situacao || 'ER', oc: (it.ocorrencias || []).map((o) => o.codigo).join('').slice(0, 10), msg: mensagem,
				aut: txt(it.autenticacao).slice(0, 64), prot: txt(it.protocolo).slice(0, 25), dreal: b.dataValida(it.dataReal) || null,
				vreal: b.r2(it.valorReal), ret: retornoId, agora,
			}, t);
			if (mov === 'C') {
				if (it.situacao === 'ER') {
					resumo.cancelamento_recusado.push(ref);
					await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET MOTIVO = :msg, ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`, { p: item.codigo, msg: `Cancelamento recusado: ${mensagem}`.slice(0, 255), agora }, t);
				} else {
					// Cancelamento aceito: o título volta a poder ser enviado (com os dados novos, se foi alterado)
					resumo.cancelados.push(ref);
					await b.executar(`UPDATE ${FIN()}.pagamento_titulo SET SITUACAO = 'CA', CANCELAR = 'N', MOTIVO = 'Pagamento cancelado no banco', ATUALIZADO_EM = :agora WHERE PAGAR_ID = :p`, { p: item.codigo, agora }, t);
					await b.executar(`UPDATE ${FIN()}.pagamento_remessa_item SET SITUACAO = 'CA', ATUALIZADO_EM = :agora WHERE MOVIMENTO = 'I' AND SEU_NUMERO = :seu AND PAGAR_ID = :p`, { seu: txt(it.seuNumero), p: item.codigo, agora }, t);
				}
				continue;
			}
			await aplicarSituacao(t, { conv, item, it, ref, resumo, agora });
		}
		for (const r of remessasTocadas) await b.executar(`UPDATE ${FIN()}.pagamento_remessa SET SITUACAO = 'R' WHERE ID = :r AND SITUACAO IN ('L', 'E', 'R')`, { r }, t);
		const contagem = Object.fromEntries(Object.entries(resumo).map(([k, v]) => [k, v.length]));
		await b.executar(`UPDATE ${FIN()}.pagamento_retorno SET RESUMO = :r WHERE ID = :id`, { id: retornoId, r: JSON.stringify(contagem) }, t);
		return { id: retornoId, convenio: conv.convenio, conta_nome: conv.conta_nome, nsa: lido.nsa, data_geracao: lido.dataGeracao, avisos: lido.avisos || [], contagem, ...resumo };
	}));
}

async function listarRetornos({ convenio = 0, limit = 50 } = {}) {
	const repl = { c: Number(convenio) || 0 };
	const linhas = await b.consultar(`SELECT r.ID AS id, r.CONVENIO_ID AS convenio_id, r.NOME_ARQUIVO AS nome_arquivo, r.NSA AS nsa, DATE_FORMAT(r.DATA_GERACAO, '%Y-%m-%d') AS data_geracao,
			r.QTD_ITENS AS qtd, r.RESUMO AS resumo, DATE_FORMAT(r.IMPORTADO_EM, '%Y-%m-%d %H:%i:%s') AS importado_em, TRIM(v.APELIDO) AS importado_por_nome, TRIM(m.NOME) AS conta_nome
		FROM ${FIN()}.pagamento_retorno r LEFT JOIN ${FIN()}.pagamento_convenio c ON c.ID = r.CONVENIO_ID LEFT JOIN ${FIN()}.ct_mvto m ON m.CODIGO = c.CONTA_ID
		LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = r.IMPORTADO_POR
		WHERE (:c = 0 OR r.CONVENIO_ID = :c) ORDER BY r.ID DESC LIMIT ${Math.min(Number(limit) || 50, 500)}`, repl);
	return linhas.map((l) => ({ ...l, resumo: (() => { try { return JSON.parse(l.resumo || '{}'); } catch (e) { return {}; } })() }));
}

// ---------- título: boleto, situação e histórico ----------

async function situacoes(codigos) {
	const lista = [...new Set((codigos || []).map(Number).filter((c) => c > 0))].slice(0, 500);
	if (!lista.length) return {};
	const api = await convenioApi.instalada();
	const linhas = await b.consultar(`SELECT pt.PAGAR_ID AS codigo, pt.SITUACAO AS situacao, pt.FORMA AS forma, pt.MOTIVO AS motivo, pt.CANCELAR AS cancelar,
			DATE_FORMAT(pt.DATA_AGENDADA, '%Y-%m-%d') AS data_agendada, pt.CODIGO_BARRAS <> '' AS tem_boleto, ${api ? `IFNULL(${sqlAndamento()}, '')` : "''"} AS andamento
		FROM ${FIN()}.pagamento_titulo pt ${api ? SQL_ANDAMENTO_JOIN() : ''} WHERE pt.PAGAR_ID IN (:lista)`, { lista }).catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
	return Object.fromEntries(linhas.map((l) => [l.codigo, { ...l, tem_boleto: !!Number(l.tem_boleto), situacao_nome: nomeSituacao(l.situacao, l.andamento), forma_nome: FORMAS[l.forma] || '' }]));
}

async function lerTitulo(codigo, t = null) {
	const api = await convenioApi.instalada(t);
	const [p] = await b.consultar(`SELECT ${api ? `IFNULL(${sqlAndamento()}, '')` : "''"} AS andamento, p.CODIGO AS codigo, p.FILIAL AS filial, p.VALOR AS valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, p.VALOR_PAGO AS valor_pago,
			p.FORNECEDOR AS fornecedor, TRIM(f.CNPJ) AS cnpj, TRIM(f.RAZAO_SOCIAL) AS razao,
			IFNULL(pt.SITUACAO, 'NE') AS situacao, IFNULL(pt.CODIGO_BARRAS, '') AS codigo_barras, IFNULL(pt.LINHA_DIGITAVEL, '') AS linha_digitavel,
			IFNULL(pt.BOLETO_VALOR, 0) AS boleto_valor, DATE_FORMAT(pt.BOLETO_VENCIMENTO, '%Y-%m-%d') AS boleto_vencimento,
			IFNULL(pt.BENEFICIARIO_DOC, '') AS beneficiario_doc, IFNULL(pt.BENEFICIARIO_NOME, '') AS beneficiario_nome, IFNULL(pt.FORMA, '') AS forma,
			IFNULL(pt.MOTIVO, '') AS motivo, IFNULL(pt.CANCELAR, 'N') AS cancelar, DATE_FORMAT(pt.DATA_AGENDADA, '%Y-%m-%d') AS data_agendada
		FROM ${FIN()}.ct_pagar p LEFT JOIN ${FIN()}.pagamento_titulo pt ON pt.PAGAR_ID = p.CODIGO ${api ? SQL_ANDAMENTO_JOIN() : ''} LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		WHERE p.CODIGO = :c`, { c: Number(codigo) || 0 }, t);
	if (!p) return null;
	return { ...p, valor: b.r2(p.valor), boleto_valor: b.r2(p.boleto_valor), situacao_nome: nomeSituacao(p.situacao, p.andamento), forma_nome: FORMAS[p.forma] || '' };
}

/**
 * Grava (ou limpa, com linha vazia) o boleto do título: linha digitável ou código de barras, conferidos pelos dígitos.
 * Devolve { antes, depois, avisos } — aviso quando o valor ou o vencimento do boleto diferem do título.
 */
async function salvarBoleto(codigo, { linha, beneficiario_doc, beneficiario_nome }, usuario) {
	return b.emTransacao(null, async (t) => {
		const antes = await lerTitulo(codigo, t);
		if (!antes) throw new ErroRemessa(404, 'Título a pagar não encontrado.');
		if (['RE', 'AG'].includes(antes.situacao)) throw new ErroRemessa(409, 'O título já foi enviado ao banco: cancele o envio em Pagamentos por remessa antes de trocar o boleto.');
		if (Number(antes.valor_pago) > 0) throw new ErroRemessa(409, 'O título já está baixado.');
		const texto = txt(linha);
		let cb = '';
		let dados = { valor: 0, vencimento: null };
		const avisos = [];
		if (texto) {
			try { cb = boleto.normalizarCodigo(texto); dados = boleto.dadosDoCodigoBarras(cb); } catch (e) { throw new ErroRemessa(422, e.message); }
			if (dados.valor > 0 && Math.abs(dados.valor - antes.valor) >= 0.01) avisos.push(`O valor do boleto (R$ ${b.moeda(dados.valor)}) é diferente do valor do título (R$ ${b.moeda(antes.valor)}): enquanto não forem iguais, o título não vai para a remessa.`);
			if (dados.vencimento && dados.vencimento !== antes.vencimento) avisos.push(`O vencimento do boleto (${b.dataBr(dados.vencimento)}) é diferente do vencimento do título (${b.dataBr(antes.vencimento)}).`);
		}
		const doc = dig(beneficiario_doc);
		if (doc && !documentoValido(doc)) throw new ErroRemessa(422, 'CPF/CNPJ do beneficiário inválido.');
		await b.executar(`INSERT INTO ${FIN()}.pagamento_titulo (PAGAR_ID, CODIGO_BARRAS, LINHA_DIGITAVEL, BOLETO_VALOR, BOLETO_VENCIMENTO, BENEFICIARIO_DOC, BENEFICIARIO_NOME, ATUALIZADO_EM, ATUALIZADO_POR)
			VALUES (:p, :cb, :linha, :valor, :venc, :doc, :nome, :agora, :u)
			ON DUPLICATE KEY UPDATE CODIGO_BARRAS = VALUES(CODIGO_BARRAS), LINHA_DIGITAVEL = VALUES(LINHA_DIGITAVEL), BOLETO_VALOR = VALUES(BOLETO_VALOR),
			BOLETO_VENCIMENTO = VALUES(BOLETO_VENCIMENTO), BENEFICIARIO_DOC = VALUES(BENEFICIARIO_DOC), BENEFICIARIO_NOME = VALUES(BENEFICIARIO_NOME),
			ATUALIZADO_EM = VALUES(ATUALIZADO_EM), ATUALIZADO_POR = VALUES(ATUALIZADO_POR)`, {
			p: antes.codigo, cb, linha: texto.slice(0, 48), valor: b.r2(dados.valor), venc: dados.vencimento || null, doc, nome: txt(beneficiario_nome).slice(0, 100),
			agora: agoraTexto(), u: Number(usuario) || 0,
		}, t);
		return { antes, depois: await lerTitulo(codigo, t), avisos };
	});
}

async function historicoTitulo(codigo) {
	return b.consultar(`SELECT i.ID AS id, i.REMESSA_ID AS remessa_id, GREATEST(r.NSA, 0) AS nsa, r.NOME_ARQUIVO AS nome_arquivo, r.SITUACAO AS remessa_situacao, i.MOVIMENTO AS movimento,
			i.FORMA AS forma, DATE_FORMAT(i.DATA_PAGAMENTO, '%Y-%m-%d') AS data_pagamento, i.VALOR AS valor, i.SITUACAO AS situacao, i.MENSAGEM AS mensagem,
			i.AUTENTICACAO AS autenticacao, DATE_FORMAT(i.DATA_REAL, '%Y-%m-%d') AS data_real, i.VALOR_REAL AS valor_real,
			DATE_FORMAT(r.GERADA_EM, '%Y-%m-%d %H:%i:%s') AS gerada_em
		FROM ${FIN()}.pagamento_remessa_item i JOIN ${FIN()}.pagamento_remessa r ON r.ID = i.REMESSA_ID WHERE i.PAGAR_ID = :c ORDER BY i.ID DESC`, { c: Number(codigo) || 0 })
		.then((l) => l.map((x) => ({ ...x, valor: b.r2(x.valor), valor_real: b.r2(x.valor_real), forma_nome: FORMAS[x.forma] || x.forma, situacao_nome: SITUACOES_ITEM[x.situacao] || x.situacao,
			remessa_situacao_nome: SITUACOES_REMESSA[x.remessa_situacao] || x.remessa_situacao })))
		.catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
}

// ---------- dados de pagamento do fornecedor ----------

async function lerDadosFornecedor(id, t = null) {
	const [f] = await b.consultar(`SELECT f.CODIGO AS fornecedor, TRIM(f.CHAVE_PIX) AS chave_pix, TRIM(f.BANCO) AS banco, TRIM(f.AGENCIA) AS agencia, TRIM(f.CONTA) AS conta,
			TRIM(f.NOME_TITULAR_CONTA) AS titular, TRIM(f.CNPJ) AS cnpj, IFNULL(d.PIX_TIPO, '') AS pix_tipo, IFNULL(d.TIPO_CONTA, 'CC') AS tipo_conta,
			IFNULL(d.DOCUMENTO_TITULAR, '') AS documento_titular
		FROM ${PUB()}.cad_forn f LEFT JOIN ${PUB()}.fornecedor_dados_pagamento d ON d.FORNECEDOR_ID = f.CODIGO WHERE f.CODIGO = :id`, { id: Number(id) || 0 }, t)
		.catch((e) => (semTabela(e) ? [] : Promise.reject(e)));
	if (!f) return null;
	return { ...f, pix_tipo_sugerido: f.pix_tipo || inferirTipoPix(f.chave_pix) || '' };
}

/** Confere a chave PIX com o tipo (mesmas regras do arquivo do banco). Devolve a mensagem do problema ou ''. */
function problemaChavePix(tipo, chave) {
	const c = txt(chave);
	if (!c) return '';
	if (!tipo) return 'Informe o tipo da chave PIX.';
	if (!TIPOS_PIX.includes(tipo)) return 'Tipo de chave PIX inválido.';
	const n = chavePixNormalizada(tipo, c);
	if (tipo === 'EMAIL' && (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(n) || n.length > 77)) return 'A chave PIX não é um e-mail válido (até 77 caracteres).';
	if (tipo === 'TELEFONE' && !/^\+55\d{10,11}$/.test(n)) return 'A chave PIX de telefone deve ter DDD e número (ex.: (11) 98888-7777).';
	if (tipo === 'CPF_CNPJ' && !documentoValido(n)) return 'A chave PIX não é um CPF/CNPJ válido.';
	if (tipo === 'ALEATORIA' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(n)) return 'A chave aleatória tem 32 letras/números em 5 blocos separados por "-".';
	return '';
}

/** Grava os dados que o cad_forn não tem: { pix_tipo, tipo_conta, documento_titular }. Devolve { antes, depois }. */
async function salvarDadosFornecedor(id, dados, usuario, t = null) {
	const antes = await lerDadosFornecedor(id, t);
	if (!antes) throw new ErroRemessa(404, 'Fornecedor não encontrado.');
	const erros = [];
	const pixTipo = txt(dados.pix_tipo).toUpperCase();
	const tipoConta = TIPOS_CONTA.includes(txt(dados.tipo_conta).toUpperCase()) ? txt(dados.tipo_conta).toUpperCase() : 'CC';
	const doc = dig(dados.documento_titular);
	const chave = dados.chave_pix !== undefined ? dados.chave_pix : antes.chave_pix;
	if (pixTipo && !TIPOS_PIX.includes(pixTipo)) erros.push('Tipo de chave PIX inválido.');
	const prob = problemaChavePix(pixTipo || antes.pix_tipo_sugerido, chave);
	if (prob) erros.push(prob);
	if (doc && !documentoValido(doc)) erros.push('CPF/CNPJ do titular da conta inválido.');
	if (erros.length) throw new ErroRemessa(422, erros.join(' '), { erros });
	await b.executar(`INSERT INTO ${PUB()}.fornecedor_dados_pagamento (FORNECEDOR_ID, PIX_TIPO, TIPO_CONTA, DOCUMENTO_TITULAR, ATUALIZADO_EM, ATUALIZADO_POR)
		VALUES (:id, :pix, :tc, :doc, :agora, :u)
		ON DUPLICATE KEY UPDATE PIX_TIPO = VALUES(PIX_TIPO), TIPO_CONTA = VALUES(TIPO_CONTA), DOCUMENTO_TITULAR = VALUES(DOCUMENTO_TITULAR),
		ATUALIZADO_EM = VALUES(ATUALIZADO_EM), ATUALIZADO_POR = VALUES(ATUALIZADO_POR)`, {
		id: Number(id), pix: txt(chave) ? (pixTipo || antes.pix_tipo_sugerido) : pixTipo, tc: tipoConta, doc, agora: agoraTexto(), u: Number(usuario) || 0,
	}, t);
	return { antes, depois: await lerDadosFornecedor(id, t) };
}

// ---------- rotina diária ----------

/**
 * Em cada convênio ativo: gera a remessa com os títulos prontos (liberação conforme o convênio), gera a de cancelamento
 * dos títulos alterados depois do envio e avisa o Financeiro (sino) — inclusive dos títulos com pendência que vencem
 * em até 3 dias. Devolve o resumo.
 */
/**
 * Rotina dos pagamentos por remessa (cron ou "Rodar a rotina agora" da tela). Pela tela vale o usuário e as empresas
 * liberadas a ele (condicaoFilial); devolve o resumo e as remessas geradas (para a auditoria).
 */
async function rotinaDiaria({ usuario = 0, condicaoFilial = '' } = {}) {
	const convs = (await listarConvenios()).filter((c) => c.ativo === 'S');
	if (!convs.length) return { convenios: 0 };
	const usuarios = await usuariosRemessa();
	const resumo = { convenios: convs.length, remessas: 0, cancelamentos: 0, pendentes: 0, geradas: [], erros: [] };
	const limite = (() => { const d = new Date(); d.setDate(d.getDate() + 3); return d.toISOString().slice(0, 10); })();
	for (const conv of convs) {
		try {
			const r = await gerar({ convenio: conv.id, usuario, condicaoFilial });
			if (r.remessa) {
				resumo.remessas += 1;
				resumo.geradas.push(r.remessa);
				await avisar(usuarios, {
					titulo: `Remessa de pagamento ${r.remessa.nome_arquivo} ${r.remessa.situacao === 'L' ? (r.remessa.canal_api ? 'liberada para o banco' : 'pronta para enviar') : 'aguardando liberação'}`,
					mensagem: `${conv.conta_nome}: ${r.remessa.qtd} pagamento(s), R$ ${b.moeda(r.remessa.valor)}.`,
				});
			}
			if (conv.canal === 'API') {
				// Cancela no banco os alterados depois do envio e envia o que já está liberado
				const envio = require('./envio_api');
				await envio.cancelar({ convenio: conv.id, condicaoFilial });
				await envio.enviarPendentes(conv.id, { usuario });
			}
			const c = await cancelarEnvio({ convenio: conv.id, usuario, condicaoFilial });
			for (const rc of c.remessas) {
				resumo.cancelamentos += 1;
				resumo.geradas.push(rc);
				await avisar(usuarios, { titulo: `Remessa de cancelamento ${rc.nome_arquivo} gerada`, mensagem: `${conv.conta_nome}: ${rc.qtd} pagamento(s) alterado(s) depois do envio ao banco.` });
			}
			const pend = (await titulos({ convenio: conv.id, situacao: 'pendentes', vencimento_ate: limite, condicaoFilial }))
				.filter((x) => !x.pendencias.every((p) => p.codigo === 'APROVACAO'));
			if (pend.length) {
				resumo.pendentes += pend.length;
				await avisar(usuarios, {
					titulo: `${pend.length} título(s) a pagar sem dados para a remessa`,
					mensagem: `${conv.conta_nome}: vencem até ${b.dataBr(limite)} e não podem ir ao banco (ex.: ${pend[0].fornecedor_nome}: ${pend[0].pendencias[0].mensagem}).`,
				});
			}
		} catch (erro) {
			console.error(`[Remessa de pagamento] Convênio ${conv.id}:`, erro.message || erro);
			resumo.erros.push({ convenio: conv.id, conta: conv.conta_nome, mensagem: erro instanceof ErroRemessa ? erro.message : 'Erro ao processar o convênio.' });
		}
	}
	return resumo;
}

module.exports = {
	ErroRemessa, FORMAS, BANCOS, CANAIS, ANDAMENTOS, limiteConferir, PREFIXO_API, SITUACOES_TITULO, SITUACOES_REMESSA, SITUACOES_ITEM, TIPOS_PIX, TIPOS_CONTA,
	listarConvenios, lerConvenio, salvarConvenio, excluirConvenio, listarFeriados, salvarFeriado, excluirFeriado,
	titulos, semInterno, gerar, listarRemessas, lerRemessa, itensDaRemessa, remessaDoItem, canaisDosTitulos, liberar, arquivo, descartar, cancelarEnvio,
	importarRetorno, listarRetornos, situacoes, lerTitulo, salvarBoleto, historicoTitulo, lerDadosFornecedor, salvarDadosFornecedor,
	problemaChavePix, rotinaDiaria, aplicarSituacao, resumoVazio, empresaDoConvenio, usuariosRemessa, avisar, _internos: { montarPagamento, inferirTipoPix, chavePixNormalizada, documentoValido },
};
