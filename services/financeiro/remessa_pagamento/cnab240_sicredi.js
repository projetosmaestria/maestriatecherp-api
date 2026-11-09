/*
 * CNAB 240 de pagamento a fornecedor do Sicredi (manual "Pagamento a Fornecedor — CNAB 240 FEBRABAN", v1.4, 04/2024).
 * Módulo puro: gera a remessa (texto) e lê o retorno, sem banco de dados nem arquivos.
 *
 * Formas desta entrega (uma forma de lançamento por lote, nesta ordem):
 *   BOLETO  → serviço 03, forma 30 (boleto Sicredi, banco 748 no código de barras) ou 31 (outros bancos): segmentos J + J-52
 *   CREDITO → serviço 20, forma 01 (crédito em conta Sicredi de até 6 dígitos, câmara 000): A + B
 *   TED     → serviço 20, forma 41 (câmara 018, finalidade do convênio): A + B
 *   PIX     → serviço 20, forma 45 (PIX transferência, câmara 009): A + B-PIX
 * Tributos (O/N) e PIX QR Code ficam para depois.
 *
 * Especificação: scratchpad cnab/layout_sicredi_pagamento.md; PDF em docs/manuais/bancos/sicredi/.
 */

const boleto = require('./boleto');
const { apenasDigitos } = require('./dias_uteis');

const BANCO = '748';
const TAMANHO = 240;
const FIM_LINHA = '\r\n';
const LIMITE_LOTES = 30; // canal Internet Banking (VAN aceita 70)
const LIMITE_MOVIMENTOS = 10000; // por lote

const FORMAS = ['BOLETO', 'CREDITO', 'TED', 'PIX'];
const TIPOS_PIX = { TELEFONE: '01', EMAIL: '02', CPF_CNPJ: '03', ALEATORIA: '04', DADOS_BANCARIOS: '05' };
const TIPOS_CONTA_PIX = { CC: '01', PG: '02', PP: '03' };
const MESES_NOME = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'O', 'N', 'D'];

// Ocorrências do retorno (Nota G099)
const OCORRENCIAS = {
	'00': 'Crédito ou débito efetivado',
	'01': 'Insuficiência de fundos - débito não efetuado',
	'02': 'Crédito ou débito cancelado pelo pagador/credor',
	'03': 'Débito autorizado pela agência - efetuado',
	11: 'Agência/conta corrente/DV inválido',
	AA: 'Controle inválido',
	AB: 'Tipo de operação inválido',
	AC: 'Tipo de serviço inválido',
	AD: 'Forma de lançamento inválida',
	AE: 'Tipo/número de inscrição inválido',
	AF: 'Código de convênio inválido',
	AG: 'Agência/conta corrente/DV inválido',
	AH: 'Nº sequencial do registro no lote inválido',
	AI: 'Código de segmento de detalhe inválido',
	AJ: 'Tipo de movimento inválido',
	AK: 'Código da câmara de compensação do banco favorecido/depositário inválido',
	AL: 'Código do banco favorecido ou depositário inválido',
	AM: 'Agência mantenedora da conta corrente do favorecido inválida',
	AN: 'Conta corrente/DV do favorecido inválido',
	AO: 'Nome do favorecido não informado',
	AP: 'Data lançamento inválido',
	AQ: 'Tipo/quantidade da moeda inválido',
	AR: 'Valor do lançamento inválido',
	AS: 'Aviso ao favorecido - identificação inválida',
	AT: 'Tipo/número de inscrição do favorecido inválido',
	AU: 'Logradouro do favorecido não informado',
	AV: 'Nº do local do favorecido não informado',
	AW: 'Cidade do favorecido não informada',
	AX: 'CEP/complemento do favorecido inválido',
	AY: 'Sigla do estado do favorecido inválida',
	AZ: 'Código/nome do banco depositário inválido',
	BA: 'Código/nome da agência depositária não informado',
	BB: 'Seu número inválido',
	BC: 'Nosso número inválido',
	BD: 'Inclusão efetuada com sucesso',
	BE: 'Alteração efetuada com sucesso',
	BF: 'Exclusão efetuada com sucesso',
	BG: 'Agência/conta impedida legalmente/bloqueada',
	BH: 'Empresa não pagou salário',
	BI: 'Falecimento do mutuário',
	BJ: 'Empresa não enviou remessa do mutuário',
	BK: 'Empresa não enviou remessa no vencimento',
	BL: 'Valor da parcela inválida',
	BM: 'Identificação do contrato inválida',
	BN: 'Operação de consignação incluída com sucesso',
	BO: 'Operação de consignação alterada com sucesso',
	BP: 'Operação de consignação excluída com sucesso',
	BQ: 'Operação de consignação liquidada com sucesso',
	CA: 'Código de barras - código do banco inválido',
	CB: 'Código de barras - código da moeda inválido',
	CC: 'Código de barras - dígito verificador geral inválido',
	CD: 'Código de barras - valor do título inválido',
	CE: 'Código de barras - campo livre inválido',
	CF: 'Valor do documento inválido',
	CG: 'Valor do abatimento inválido',
	CH: 'Valor do desconto inválido',
	CI: 'Valor de mora inválido',
	CJ: 'Valor da multa inválido',
	CK: 'Valor do IR inválido',
	CL: 'Valor do ISS inválido',
	CM: 'Valor do IOF inválido',
	CN: 'Valor de outras deduções inválido',
	CO: 'Valor de outros acréscimos inválido',
	CP: 'Valor do INSS inválido',
	HA: 'Lote não aceito',
	HB: 'Inscrição da empresa inválida para o contrato',
	HC: 'Convênio com a empresa inexistente/inválido para o contrato',
	HD: 'Agência/conta corrente da empresa inexistente/inválido para o contrato',
	HE: 'Tipo de serviço inválido para o contrato',
	HF: 'Conta corrente da empresa com saldo insuficiente',
	HG: 'Lote de serviço fora de sequência',
	HH: 'Lote de serviço inválido',
	HI: 'Arquivo não aceito',
	HJ: 'Tipo de registro inválido',
	HK: 'Código remessa/retorno inválido',
	HL: 'Versão de leiaute inválida',
	HM: 'Mutuário não identificado',
	HN: 'Tipo do benefício não permite empréstimo',
	HO: 'Benefício cessado/suspenso',
	HP: 'Benefício possui representante legal',
	HQ: 'Benefício é do tipo PA (pensão alimentícia)',
	HR: 'Quantidade de contratos permitida excedida',
	HS: 'Benefício não pertence ao banco informado',
	HT: 'Início do desconto informado já ultrapassado',
	HU: 'Número da parcela inválida',
	HV: 'Quantidade de parcela inválida',
	HW: 'Margem consignável excedida para o mutuário dentro do prazo do contrato',
	HX: 'Empréstimo já cadastrado',
	HY: 'Empréstimo inexistente',
	HZ: 'Empréstimo já encerrado',
	H1: 'Arquivo sem trailer',
	H2: 'Mutuário sem crédito na competência',
	H3: 'Não descontado - outros motivos',
	H4: 'Retorno de crédito não pago',
	H5: 'Cancelamento de empréstimo retroativo',
	H6: 'Outros motivos de glosa',
	H7: 'Margem consignável excedida para o mutuário acima do prazo do contrato',
	H8: 'Mutuário desligado do empregador',
	H9: 'Mutuário afastado por licença',
	PA: 'PIX não efetivado',
	PB: 'Transação interrompida devido a erro no PSP do recebedor',
	PC: 'Número da conta transacional encerrada no PSP do recebedor',
	PD: 'Tipo incorreto para a conta transacional especificada',
	PE: 'Tipo de transação não é suportado/autorizado na conta transacional especificada',
	PF: 'CPF/CNPJ do usuário recebedor não é consistente com o titular da conta transacional especificada',
	PG: 'CPF/CNPJ do usuário recebedor incorreto',
	PH: 'Ordem rejeitada pelo PSP do recebedor',
	PI: 'ISPB do PSP do pagador inválido ou inexistente',
	PJ: 'Chave não cadastrada no DICT',
	PK: 'QR Code inválido/vencido',
	PL: 'Forma de iniciação inválida',
	PM: 'Chave de pagamento inválida',
	PN: 'Chave de pagamento não informada',
	TA: 'Lote não aceito - totais do lote com diferença',
	YA: 'Título não encontrado',
	YB: 'Identificador registro opcional inválido',
	YC: 'Código padrão inválido',
	YD: 'Código de ocorrência inválido',
	YE: 'Complemento de ocorrência inválido',
	YF: 'Alegação já informada',
	ZA: 'Agência/conta do favorecido substituída',
	ZB: 'Divergência entre o primeiro e o último nome do beneficiário versus o nome na Receita Federal',
	ZC: 'Confirmação de antecipação de valor',
	ZD: 'Antecipação parcial de valor',
	ZE: 'Título bloqueado na base',
	ZF: 'Sistema em contingência - título valor maior que referência',
	ZG: 'Sistema em contingência - título vencido',
	ZH: 'Sistema em contingência - título indexado',
	ZI: 'Beneficiário divergente',
	ZJ: 'Limite de pagamentos parciais excedido',
	ZK: 'Boleto já liquidado',
};

// Confirmações (não são erro); os códigos "Z" são informativos
const OCORRENCIAS_OK = new Set(['00', '02', '03', 'BD', 'BE', 'BF', 'BN', 'BO', 'BP', 'BQ']);

class ErroCnab extends Error {
	constructor(problemas) {
		const lista = problemas.map((p) => (p.seuNumero ? `${p.seuNumero}: ` : '') + p.mensagem);
		super(`A remessa não foi gerada: ${problemas.length} problema(s). ${lista.slice(0, 5).join('; ')}${lista.length > 5 ? '...' : ''}`);
		this.name = 'ErroCnab';
		this.problemas = problemas;
	}
}

/* ---------------------------------------------------------------- formatação ---------------------------------------------------------------- */

// Caracteres sugeridos pelo manual (p. 5): números, maiúsculas, espaço e ! * - $ ( ) [ ] { } , . ; : / \ # % & @ + = ? _
const PROIBIDOS = /[^0-9A-Z !*\-$()[\]{},.;:/\\#%&@+=?_]/g;
const PROIBIDOS_CHAVE = /[^0-9A-Za-z !*\-$()[\]{},.;:/\\#%&@+=?_]/g;

function semAcento(texto) {
	return String(texto === undefined || texto === null ? '' : texto).normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Alfanumérico: sem acento, maiúsculas, só caracteres permitidos, alinhado à esquerda com brancos
function alfa(texto, tamanho) {
	return semAcento(texto).toUpperCase().replace(PROIBIDOS, ' ').slice(0, tamanho).padEnd(tamanho, ' ');
}

// Chave PIX: mantém minúsculas (e-mail sempre minúsculo, chave aleatória como veio)
function alfaChave(texto, tamanho) {
	return semAcento(texto).replace(PROIBIDOS_CHAVE, ' ').slice(0, tamanho).padEnd(tamanho, ' ');
}

// Numérico: só dígitos, zeros à esquerda; excesso é erro de programação (a validação deveria ter barrado)
function num(valor, tamanho) {
	const d = apenasDigitos(valor);
	if (d.length > tamanho) throw new Error(`Valor "${valor}" não cabe em ${tamanho} posições numéricas.`);
	return d.padStart(tamanho, '0');
}

function brancos(tamanho) {
	return ' '.repeat(tamanho);
}

// Reais → centavos, arredondando sem erro de ponto flutuante (1.005 → 101)
function centavos(valor) {
	const n = Number(valor || 0);
	if (!Number.isFinite(n)) throw new Error(`Valor inválido: ${valor}.`);
	const texto = String(Math.abs(n));
	const c = texto.includes('e') ? Math.round(Math.abs(n) * 100) : Math.round(Number(`${texto}e2`));
	return n < 0 ? -c : c;
}

function valorCnab(valor, tamanho) {
	return String(centavos(valor)).padStart(tamanho, '0');
}

function dataCnab(iso) {
	if (!iso) return '00000000';
	const [a, m, d] = String(iso).slice(0, 10).split('-');
	return `${d}${m}${a}`;
}

function dataIso(ddmmaaaa) {
	const d = String(ddmmaaaa || '').trim();
	if (!/^\d{8}$/.test(d) || d === '00000000') return null;
	return `${d.slice(4, 8)}-${d.slice(2, 4)}-${d.slice(0, 2)}`;
}

function dv(texto) {
	return String(texto === undefined || texto === null ? '' : texto).trim().toUpperCase().slice(0, 1);
}

function dois(n) {
	return String(n).padStart(2, '0');
}

// Junta as partes e confere o tamanho (proteção contra erro de layout)
function registro(partes, nome) {
	const linha = partes.join('');
	if (linha.length !== TAMANHO) throw new Error(`Registro ${nome} com ${linha.length} posições (esperado ${TAMANHO}).`);
	return linha;
}

/* ---------------------------------------------------------------- validação ---------------------------------------------------------------- */

function cpfValido(cpf) {
	const c = apenasDigitos(cpf);
	if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
	for (let t = 9; t < 11; t++) {
		let soma = 0;
		for (let i = 0; i < t; i++) soma += Number(c[i]) * (t + 1 - i);
		const d = ((soma * 10) % 11) % 10;
		if (d !== Number(c[t])) return false;
	}
	return true;
}

function cnpjValido(cnpj) {
	const c = apenasDigitos(cnpj);
	if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
	const calc = (base) => {
		let soma = 0;
		let peso = base.length - 7;
		for (let i = 0; i < base.length; i++) {
			soma += Number(base[i]) * peso--;
			if (peso < 2) peso = 9;
		}
		const r = soma % 11;
		return r < 2 ? 0 : 11 - r;
	};
	return calc(c.slice(0, 12)) === Number(c[12]) && calc(c.slice(0, 13)) === Number(c[13]);
}

function documentoValido(tipo, documento) {
	const t = Number(tipo);
	if (t === 1) return cpfValido(documento);
	if (t === 2) return cnpjValido(documento);
	return false;
}

function dataValida(iso) {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
	if (!m) return false;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

function numericoAte(valor, tamanho) {
	const s = String(valor === undefined || valor === null ? '' : valor).trim();
	return /^\d+$/.test(s) && s.length <= tamanho;
}

// Normaliza a chave como ela vai no arquivo (telefone com +55, e-mail minúsculo, CPF/CNPJ só dígitos, aleatória como veio)
function normalizarChavePix(tipo, chave) {
	const bruto = String(chave === undefined || chave === null ? '' : chave).trim();
	if (tipo === 'TELEFONE') {
		const d = apenasDigitos(bruto);
		if (bruto.startsWith('+')) return `+${d}`;
		if (d.length === 11) return `+55${d}`;
		if (d.length === 13 && d.startsWith('55')) return `+${d}`;
		return bruto;
	}
	if (tipo === 'EMAIL') return bruto.toLowerCase();
	if (tipo === 'CPF_CNPJ') return apenasDigitos(bruto);
	return bruto;
}

function validarChavePix(tipo, chave) {
	const c = normalizarChavePix(tipo, chave);
	if (!c) return 'Chave PIX não informada.';
	if (tipo === 'TELEFONE' && !/^\+55\d{2}9\d{8}$/.test(c)) return 'Chave PIX de telefone inválida: use +55, DDD e o celular com 9 dígitos (+55DDNNNNNNNNN).';
	if (tipo === 'EMAIL' && (c.length > 77 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c))) return 'Chave PIX de e-mail inválida (precisa de "@" e no máximo 77 caracteres).';
	if (tipo === 'ALEATORIA' && !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(c)) {
		return 'Chave PIX aleatória inválida: são 32 caracteres hexadecimais em 5 blocos com traços (8-4-4-4-12).';
	}
	if (tipo === 'CPF_CNPJ' && !(cpfValido(c) || cnpjValido(c))) return 'Chave PIX de CPF/CNPJ inválida (dígito verificador não confere).';
	return '';
}

function tipoInscricaoDoDocumento(doc) {
	const d = apenasDigitos(doc);
	return d.length === 14 ? 2 : d.length === 11 ? 1 : 0;
}

function validar(opcoes) {
	const problemas = [];
	const add = (seuNumero, campo, mensagem) => problemas.push({ seuNumero: seuNumero || null, campo, mensagem });
	const e = opcoes.empresa || {};

	if (![1, 2].includes(Number(e.tipoInscricao))) add(null, 'empresa.tipoInscricao', 'Tipo de inscrição da empresa deve ser 1 (CPF) ou 2 (CNPJ).');
	else if (!documentoValido(e.tipoInscricao, e.documento)) add(null, 'empresa.documento', 'CPF/CNPJ da empresa inválido.');
	if (!String(e.nome || '').trim()) add(null, 'empresa.nome', 'Nome da empresa não informado.');
	if (!numericoAte(e.agencia, 5)) add(null, 'empresa.agencia', 'Agência da empresa deve ter até 5 dígitos.');
	if (!numericoAte(e.conta, 12)) add(null, 'empresa.conta', 'Conta da empresa deve ter até 12 dígitos.');
	if (!/^[0-9X]?$/i.test(dv(e.contaDv)) || !String(e.contaDv || '').trim()) add(null, 'empresa.contaDv', 'Dígito da conta da empresa não informado.');
	if (!/^[0-9A-Z]{3,4}$/i.test(String(e.convenio || '').trim())) add(null, 'empresa.convenio', 'O convênio do Sicredi deve ter 3 ou 4 caracteres.');
	if (e.endereco && e.endereco.cep && apenasDigitos(e.endereco.cep).length !== 8) add(null, 'empresa.endereco.cep', 'CEP da empresa deve ter 8 dígitos.');
	if (!Number.isInteger(Number(opcoes.nsa)) || Number(opcoes.nsa) < 1 || Number(opcoes.nsa) > 999999) add(null, 'nsa', 'Número sequencial do arquivo (NSA) deve ser de 1 a 999999.');
	const seq = Number(opcoes.sequenciaDia || 0);
	if (!Number.isInteger(seq) || seq < 0 || seq > 99) add(null, 'sequenciaDia', 'Sequência do arquivo no dia deve ser de 0 a 99.');
	if (opcoes.finalidadeTed !== undefined && !/^\d{5}$/.test(String(opcoes.finalidadeTed))) add(null, 'finalidadeTed', 'Finalidade de TED deve ter 5 dígitos (ex.: 00005).');

	const pagamentos = Array.isArray(opcoes.pagamentos) ? opcoes.pagamentos : [];
	if (!pagamentos.length) add(null, 'pagamentos', 'Nenhum pagamento para a remessa.');

	const vistos = new Set();
	pagamentos.forEach((p, i) => {
		const sn = String(p.seuNumero || '').trim();
		const ref = sn || `pagamento ${i + 1}`;
		if (!sn) add(ref, 'seuNumero', 'Seu número não informado.');
		else if (sn.length > 20) add(sn, 'seuNumero', 'Seu número deve ter até 20 caracteres.');
		else if (vistos.has(sn.toUpperCase())) add(sn, 'seuNumero', 'Seu número repetido na remessa.');
		vistos.add(sn.toUpperCase());

		const forma = String(p.forma || '').toUpperCase();
		if (!FORMAS.includes(forma)) {
			add(ref, 'forma', `Forma de pagamento "${p.forma || ''}" não é aceita (use BOLETO, PIX, TED ou CREDITO).`);
			return;
		}
		if (!dataValida(p.data)) add(ref, 'data', 'Data do pagamento inválida (use AAAA-MM-DD).');
		if (!(Number(p.valor) > 0) || centavos(p.valor) <= 0) add(ref, 'valor', 'Valor do pagamento deve ser maior que zero.');

		if (forma === 'BOLETO') {
			validarBoleto(p, ref, add);
			return;
		}

		const f = p.favorecido || {};
		if (!String(f.nome || '').trim()) add(ref, 'favorecido.nome', 'Nome do favorecido não informado.');
		const pixTipo = forma === 'PIX' ? String(f.pixTipo || '').toUpperCase() : '';
		// PIX por telefone, e-mail e aleatória: o banco não valida banco, agência, conta nem documento (p. 13)
		const pixSemConta = forma === 'PIX' && ['TELEFONE', 'EMAIL', 'ALEATORIA', 'CPF_CNPJ'].includes(pixTipo);
		const docInformado = apenasDigitos(f.documento) !== '';
		if (!pixSemConta || (docInformado && pixTipo !== 'CPF_CNPJ')) {
			if (![1, 2].includes(Number(f.tipoInscricao))) add(ref, 'favorecido.tipoInscricao', 'Tipo de inscrição do favorecido deve ser 1 (CPF) ou 2 (CNPJ).');
			else if (!documentoValido(f.tipoInscricao, f.documento)) add(ref, 'favorecido.documento', 'CPF/CNPJ do favorecido inválido.');
		}

		if (forma === 'PIX') {
			if (!TIPOS_PIX[pixTipo]) {
				add(ref, 'favorecido.pixTipo', 'Tipo de chave PIX inválido (TELEFONE, EMAIL, CPF_CNPJ, ALEATORIA ou DADOS_BANCARIOS).');
				return;
			}
			if (pixTipo !== 'DADOS_BANCARIOS') {
				const msg = validarChavePix(pixTipo, f.pixChave);
				if (msg) add(ref, 'favorecido.pixChave', msg);
				// Dados bancários opcionais: se vierem, precisam ser numéricos
				if (f.banco && !numericoAte(f.banco, 3)) add(ref, 'favorecido.banco', 'Banco do favorecido deve ter 3 dígitos.');
				if (f.agencia && !numericoAte(f.agencia, 5)) add(ref, 'favorecido.agencia', 'Agência do favorecido deve ter até 5 dígitos.');
				if (f.conta && !numericoAte(f.conta, 12)) add(ref, 'favorecido.conta', 'Conta do favorecido deve ter até 12 dígitos.');
				return;
			}
			if (!/^\d{8}$/.test(String(f.ispb || '').trim())) add(ref, 'favorecido.ispb', 'ISPB do banco do favorecido deve ter 8 dígitos.');
			if (!TIPOS_CONTA_PIX[String(f.tipoConta || 'CC').toUpperCase()]) add(ref, 'favorecido.tipoConta', 'Tipo de conta deve ser CC (corrente), PG (pagamento) ou PP (poupança).');
		}

		// CREDITO, TED e PIX por dados bancários: banco, agência e conta obrigatórios
		if (forma === 'CREDITO' && f.banco && apenasDigitos(f.banco).padStart(3, '0') !== BANCO) {
			add(ref, 'favorecido.banco', 'Crédito em conta só para contas Sicredi (748); para outro banco use TED ou PIX.');
		}
		if (forma !== 'CREDITO' && !numericoAte(f.banco, 3)) add(ref, 'favorecido.banco', 'Banco do favorecido deve ter 3 dígitos.');
		if (!numericoAte(f.agencia, 5)) add(ref, 'favorecido.agencia', 'Agência do favorecido deve ter até 5 dígitos, só números.');
		if (!numericoAte(f.conta, 12)) add(ref, 'favorecido.conta', 'Conta do favorecido deve ter até 12 dígitos, só números.');
		else if (forma === 'CREDITO' && String(f.conta).trim().replace(/^0+/, '').length > 6) {
			add(ref, 'favorecido.conta', 'Conta Sicredi com mais de 6 dígitos (Woop, Plataforma) não aceita crédito em conta: pague por PIX dados bancários.');
		}
		if (!/^[0-9X]$/i.test(dv(f.contaDv))) add(ref, 'favorecido.contaDv', 'Dígito da conta do favorecido não informado.');
		if (f.agenciaDv && !/^[0-9X]$/i.test(dv(f.agenciaDv))) add(ref, 'favorecido.agenciaDv', 'Dígito da agência do favorecido inválido.');
	});
	return problemas;
}

function validarBoleto(p, ref, add) {
	const b = p.boleto || {};
	let cb = '';
	try {
		cb = boleto.normalizarCodigo(b.codigoBarras);
	} catch (erro) {
		add(ref, 'boleto.codigoBarras', erro.message);
	}
	if (b.vencimento && !dataValida(b.vencimento)) add(ref, 'boleto.vencimento', 'Vencimento do boleto inválido (use AAAA-MM-DD).');
	if (b.valorNominal !== undefined && b.valorNominal !== null && !(Number(b.valorNominal) >= 0)) add(ref, 'boleto.valorNominal', 'Valor nominal do boleto inválido.');
	if (Number(b.desconto || 0) < 0) add(ref, 'boleto.desconto', 'Desconto do boleto não pode ser negativo.');
	if (Number(b.acrescimo || 0) < 0) add(ref, 'boleto.acrescimo', 'Acréscimo do boleto não pode ser negativo.');
	if (cb && !b.vencimento && !boleto.dadosDoCodigoBarras(cb).vencimento && !dataValida(p.data)) add(ref, 'boleto.vencimento', 'Informe o vencimento do boleto.');
	const ben = b.beneficiario || {};
	if (!String(ben.nome || (p.favorecido && p.favorecido.nome) || '').trim()) add(ref, 'boleto.beneficiario.nome', 'Nome do beneficiário do boleto não informado.');
	if (![1, 2].includes(Number(ben.tipoInscricao))) add(ref, 'boleto.beneficiario.tipoInscricao', 'Tipo de inscrição do beneficiário deve ser 1 (CPF) ou 2 (CNPJ).');
	else if (!documentoValido(ben.tipoInscricao, ben.documento)) add(ref, 'boleto.beneficiario.documento', 'CPF/CNPJ do beneficiário do boleto inválido.');
	const pag = b.pagador;
	if (pag) {
		if (!String(pag.nome || '').trim()) add(ref, 'boleto.pagador.nome', 'Nome do pagador do boleto não informado.');
		if (![1, 2].includes(Number(pag.tipoInscricao)) || !documentoValido(pag.tipoInscricao, pag.documento)) add(ref, 'boleto.pagador.documento', 'CPF/CNPJ do pagador do boleto inválido.');
	}
}

/* ---------------------------------------------------------------- registros ---------------------------------------------------------------- */

function cabecalhoEmpresa(e) {
	// Posições 18 a 72, iguais no header de arquivo e no de lote
	return [
		num(e.tipoInscricao, 1),
		num(e.documento, 14),
		// Manual ambíguo: convênio X(4) em 33–36 (as ocorrências AF e HB citam 33–52 e 33–38); alinhado à esquerda
		alfa(String(e.convenio).trim(), 4),
		brancos(16),
		num(e.agencia, 5),
		alfa(dv(e.agenciaDv), 1),
		num(e.conta, 12),
		alfa(dv(e.contaDv), 1),
		brancos(1),
		alfa(e.nome, 30),
	];
}

function headerArquivo(o) {
	const d = o.dataGeracao;
	return registro([
		BANCO, '0000', '0', brancos(9),
		...cabecalhoEmpresa(o.empresa),
		alfa('SICREDI', 30),
		brancos(10),
		'1',
		`${dois(d.getDate())}${dois(d.getMonth() + 1)}${d.getFullYear()}`,
		`${dois(d.getHours())}${dois(d.getMinutes())}${dois(d.getSeconds())}`,
		num(o.nsa, 6),
		// Manual ambíguo: versão "livre"; a ocorrência HL pede 089
		num(o.versaoArquivo, 3),
		'01600', // densidade: livre, 5 dígitos
		brancos(20),
		brancos(20),
		brancos(29),
	], 'header de arquivo');
}

function headerLote(o, lote) {
	const end = o.empresa.endereco || {};
	const cep = apenasDigitos(end.cep).padStart(8, '0').slice(0, 8);
	return registro([
		BANCO, num(lote.lote, 4), '1', 'C',
		lote.tipoServico, lote.formaLancamento, num(lote.versao, 3),
		brancos(1),
		...cabecalhoEmpresa(o.empresa),
		alfa(o.mensagem || '', 40),
		alfa(end.logradouro, 30),
		num(apenasDigitos(end.numero).slice(-5), 5),
		alfa(end.complemento, 15),
		alfa(end.cidade, 20),
		cep.slice(0, 5),
		cep.slice(5, 8),
		alfa(end.uf, 2),
		// Manual ambíguo: layout traz filler em 223–230, mas a ocorrência AB exige "01" em 223–224 (forma de pagamento do
		// serviço FEBRABAN: débito em conta corrente)
		'01',
		brancos(6),
		brancos(10),
	], 'header de lote');
}

function movimento(o) {
	return o.cancelamento ? ['9', '99'] : ['0', '00'];
}

function segmentoA(o, lote, seq, p) {
	const f = p.favorecido || {};
	const forma = lote.forma;
	const pixTipo = String(f.pixTipo || '').toUpperCase();
	const camara = forma === 'TED' ? '018' : forma === 'PIX' ? '009' : '000';
	const banco = forma === 'CREDITO' ? BANCO : f.banco;
	// PIX por chave (telefone, e-mail, CPF/CNPJ, aleatória): banco/agência/conta não são validados e podem ir zerados.
	// Manual ambíguo: a nota "** ... deve ser informado '0'" não diz o campo; entendemos os DVs de agência e conta.
	const pixChave = forma === 'PIX' && pixTipo !== 'DADOS_BANCARIOS';
	const agDv = dv(f.agenciaDv) || (pixChave ? '0' : '');
	const contaDv = dv(f.contaDv) || (pixChave ? '0' : '');
	return registro([
		BANCO, num(lote.lote, 4), '3', num(seq, 5), 'A',
		...movimento(o),
		camara,
		num(banco, 3),
		num(f.agencia, 5),
		alfa(agDv, 1),
		num(f.conta, 12),
		alfa(contaDv, 1),
		brancos(1),
		alfa(f.nome, 30),
		alfa(p.seuNumero, 20),
		dataCnab(p.data),
		'BRL',
		num(0, 15),
		valorCnab(p.valor, 15),
		brancos(20),
		// Manual ambíguo: data real e valor real (retorno) sem regra para a remessa; zeros
		num(0, 8),
		num(0, 15),
		alfa(p.mensagem || '', 40),
		brancos(2), // finalidade DOC (descontinuado)
		forma === 'TED' ? num(o.finalidadeTed, 5) : brancos(5),
		brancos(2),
		brancos(3),
		'0', // não emite aviso ao favorecido
		brancos(10),
	], 'segmento A');
}

function enderecoFavorecido(f) {
	const end = f.endereco || {};
	const cep = apenasDigitos(end.cep);
	return [
		alfa(end.logradouro, 30),
		num(apenasDigitos(end.numero).slice(-5), 5),
		alfa(end.complemento, 15),
		alfa(end.bairro, 15),
		alfa(end.cidade, 20),
		// Manual ambíguo: CEP 118–125 (8) no layout; AX/G023 falam em 5 + 3; são as mesmas 8 posições
		num(cep.slice(0, 8), 8),
		alfa(end.uf, 2),
	];
}

function segmentoB(o, lote, seq, p) {
	const f = p.favorecido || {};
	return registro([
		BANCO, num(lote.lote, 4), '3', num(seq, 5), 'B',
		brancos(3),
		num(f.tipoInscricao, 1),
		num(f.documento, 14),
		...enderecoFavorecido(f),
		num(0, 8), // vencimento
		valorCnab(p.valor, 15), // valor do documento
		num(0, 15), num(0, 15), num(0, 15), num(0, 15), // abatimento, desconto, mora, multa
		// Manual ambíguo: 211–225, 227–232 e 233–240 são 9(n) com conteúdo "Brancos"; seguimos o exemplo da p. 4:
		// brancos em 211–225, "0" do aviso em 226, zeros no SIAPE (227–232) e brancos no fim
		brancos(15),
		'0',
		num(0, 6),
		brancos(8),
	], 'segmento B');
}

function segmentoBPix(o, lote, seq, p) {
	const f = p.favorecido || {};
	const tipo = String(f.pixTipo || '').toUpperCase();
	const chave = normalizarChavePix(tipo, f.pixChave);
	let tipoInsc = Number(f.tipoInscricao) || 0;
	let documento = apenasDigitos(f.documento);
	if (tipo === 'CPF_CNPJ') {
		// A chave é o próprio CPF/CNPJ em 19–32 (vale este, não o de 128)
		documento = chave;
		tipoInsc = tipoInscricaoDoDocumento(chave);
	}
	if (!documento) tipoInsc = 0;
	const comum = [
		BANCO, num(lote.lote, 4), '3', num(seq, 5), 'B',
		TIPOS_PIX[tipo],
		brancos(1),
		num(tipoInsc, 1),
		num(documento, 14),
		alfa(p.txid || '', 30), // Informação 10 (TXID, opcional)
	];
	let resto;
	if (tipo === 'DADOS_BANCARIOS') {
		resto = [
			brancos(5),
			num(documento, 14) + num(f.ispb, 8) + TIPOS_CONTA_PIX[String(f.tipoConta || 'CC').toUpperCase()],
			brancos(141),
		];
	} else {
		resto = [
			brancos(65), // Informação 11 (recomendado em branco)
			tipo === 'CPF_CNPJ' ? brancos(99) : alfaChave(chave, 99),
			brancos(6),
		];
	}
	return registro([...comum, ...resto, brancos(8)], 'segmento B PIX');
}

function segmentoJ(o, lote, seq, p, cb, dadosCb) {
	const b = p.boleto || {};
	const ben = b.beneficiario || {};
	const nominal = b.valorNominal !== undefined && b.valorNominal !== null ? b.valorNominal : dadosCb.valor || p.valor;
	return registro([
		BANCO, num(lote.lote, 4), '3', num(seq, 5), 'J',
		...movimento(o),
		cb,
		alfa(ben.nome || (p.favorecido && p.favorecido.nome), 30),
		dataCnab(b.vencimento || dadosCb.vencimento || p.data),
		valorCnab(nominal, 15),
		valorCnab(b.desconto || 0, 15),
		valorCnab(b.acrescimo || 0, 15),
		dataCnab(p.data),
		valorCnab(p.valor, 15),
		num(0, 15),
		alfa(p.seuNumero, 20),
		brancos(20),
		'09',
		brancos(6),
		brancos(10),
	], 'segmento J');
}

function segmentoJ52(o, lote, seq, p) {
	const b = p.boleto || {};
	const ben = b.beneficiario || {};
	const pag = b.pagador || { tipoInscricao: o.empresa.tipoInscricao, documento: o.empresa.documento, nome: o.empresa.nome };
	return registro([
		BANCO, num(lote.lote, 4), '3', num(seq, 5), 'J',
		brancos(1),
		// Manual ambíguo: o layout cita a Nota G012 para o código de movimento; usamos "00" (conteúdo da tabela).
		// No cancelamento só o segmento principal (J) muda para 999 (p. 25).
		'00',
		'52',
		num(pag.tipoInscricao, 1),
		num(pag.documento, 15),
		alfa(pag.nome, 40),
		num(ben.tipoInscricao, 1),
		num(ben.documento, 15),
		alfa(ben.nome || (p.favorecido && p.favorecido.nome), 40),
		'0', num(0, 15), brancos(40), // sem sacador/avalista
		brancos(53),
	], 'segmento J-52');
}

function trailerLote(lote, qtdRegistros, somaCentavos) {
	return registro([
		BANCO, num(lote.lote, 4), '5', brancos(9),
		num(qtdRegistros, 6),
		String(somaCentavos).padStart(18, '0'),
		num(0, 18),
		// Manual ambíguo: número do aviso de débito é 9(006) com conteúdo "Branco"; zeros (campo numérico)
		num(0, 6),
		brancos(165),
		brancos(10),
	], 'trailer de lote');
}

function trailerArquivo(qtdLotes, qtdRegistros) {
	return registro([BANCO, '9999', '9', brancos(9), num(qtdLotes, 6), num(qtdRegistros, 6), num(0, 6), brancos(205)], 'trailer de arquivo');
}

/* ---------------------------------------------------------------- remessa ---------------------------------------------------------------- */

function nomeArquivo(convenio, data, sequencia) {
	const c = String(convenio).trim().toUpperCase();
	const ss = dois(sequencia);
	if (c.length === 3) return `${c}${dois(data.getDate())}${MESES_NOME[data.getMonth()]}${ss}.REM`;
	if (c.length === 4) return `${c}${dois(data.getDate())}${ss}.REM`;
	throw new ErroCnab([{ seuNumero: null, campo: 'empresa.convenio', mensagem: 'O convênio do Sicredi deve ter 3 ou 4 caracteres.' }]);
}

// Grupo do pagamento, na ordem dos lotes: BOLETO 30, BOLETO 31, CREDITO, TED, PIX
function grupoDoPagamento(p, versoes) {
	const forma = String(p.forma).toUpperCase();
	if (forma === 'BOLETO') {
		const cb = boleto.normalizarCodigo(p.boleto.codigoBarras);
		const proprio = cb.slice(0, 3) === BANCO;
		// Manual ambíguo: versão do lote "livre"; HL cita 045 (PAGFOR), 040 (títulos) e 012 (tributos)
		return { ordem: proprio ? 0 : 1, forma, tipoServico: '03', formaLancamento: proprio ? '30' : '31', versao: versoes.boleto };
	}
	if (forma === 'CREDITO') return { ordem: 2, forma, tipoServico: '20', formaLancamento: '01', versao: versoes.pagfor };
	if (forma === 'TED') return { ordem: 3, forma, tipoServico: '20', formaLancamento: '41', versao: versoes.pagfor };
	return { ordem: 4, forma, tipoServico: '20', formaLancamento: '45', versao: versoes.pagfor };
}

/*
 * Gera a remessa. Valida tudo antes e lança ErroCnab com a lista completa de problemas.
 * Devolve { conteudo, nomeArquivo, lotes: [{ lote, forma, formaLancamento, qtd, valor }], itens: [{ seuNumero, lote, forma }] }.
 */
function gerarRemessa(entrada) {
	const o = {
		versaoArquivo: '089',
		versaoLote: '045',
		versaoLoteBoleto: '040',
		finalidadeTed: '00005',
		sequenciaDia: 0,
		cancelamento: false,
		...entrada,
		dataGeracao: entrada && entrada.dataGeracao ? new Date(entrada.dataGeracao) : new Date(),
	};
	const maxPorLote = Number(o.maxPorLote) || LIMITE_MOVIMENTOS;

	const problemas = validar(o);
	if (problemas.length) throw new ErroCnab(problemas);

	// Agrupa por forma de lançamento, mantendo a ordem de chegada dentro de cada uma
	const versoes = { pagfor: o.versaoLote, boleto: o.versaoLoteBoleto };
	const grupos = new Map();
	for (const p of o.pagamentos) {
		const g = grupoDoPagamento(p, versoes);
		const chave = `${g.ordem}`;
		if (!grupos.has(chave)) grupos.set(chave, { ...g, pagamentos: [] });
		grupos.get(chave).pagamentos.push(p);
	}
	const lotes = [];
	[...grupos.values()].sort((a, b) => a.ordem - b.ordem).forEach((g) => {
		for (let i = 0; i < g.pagamentos.length; i += maxPorLote) {
			lotes.push({ ...g, lote: lotes.length + 1, pagamentos: g.pagamentos.slice(i, i + maxPorLote) });
		}
	});
	if (lotes.length > LIMITE_LOTES) {
		throw new ErroCnab([{ seuNumero: null, campo: 'pagamentos', mensagem: `A remessa ficaria com ${lotes.length} lotes; o limite do Internet Banking é ${LIMITE_LOTES}. Divida em mais arquivos.` }]);
	}

	const linhas = [headerArquivo(o)];
	const resumo = [];
	const itens = [];
	for (const lote of lotes) {
		const inicio = linhas.length;
		linhas.push(headerLote(o, lote));
		let seq = 0;
		let soma = 0;
		for (const p of lote.pagamentos) {
			if (lote.forma === 'BOLETO') {
				const cb = boleto.normalizarCodigo(p.boleto.codigoBarras);
				const dadosCb = boleto.dadosDoCodigoBarras(cb, o.dataGeracao);
				linhas.push(segmentoJ(o, lote, ++seq, p, cb, dadosCb));
				linhas.push(segmentoJ52(o, lote, ++seq, p));
			} else {
				linhas.push(segmentoA(o, lote, ++seq, p));
				linhas.push(lote.forma === 'PIX' ? segmentoBPix(o, lote, ++seq, p) : segmentoB(o, lote, ++seq, p));
			}
			soma += centavos(p.valor);
			itens.push({ seuNumero: String(p.seuNumero).trim(), lote: lote.lote, forma: lote.forma });
		}
		const qtdRegistros = linhas.length - inicio + 1;
		linhas.push(trailerLote(lote, qtdRegistros, soma));
		resumo.push({ lote: lote.lote, forma: lote.forma, tipoServico: lote.tipoServico, formaLancamento: lote.formaLancamento, qtd: lote.pagamentos.length, valor: soma / 100 });
	}
	linhas.push(trailerArquivo(lotes.length, linhas.length + 1));

	return {
		conteudo: linhas.join(FIM_LINHA) + FIM_LINHA,
		nomeArquivo: nomeArquivo(o.empresa.convenio, o.dataGeracao, Number(o.sequenciaDia || 0)),
		lotes: resumo,
		itens,
	};
}

/* ---------------------------------------------------------------- retorno ---------------------------------------------------------------- */

const FORMA_DO_LANCAMENTO = {
	'01': 'CREDITO', 10: 'OP', 11: 'CONTA_CONSUMO', 16: 'TRIBUTO', 17: 'TRIBUTO', 18: 'TRIBUTO',
	30: 'BOLETO', 31: 'BOLETO', 41: 'TED', 45: 'PIX', 47: 'PIX_QRCODE',
};

function lerOcorrencias(campo) {
	const lista = [];
	const texto = String(campo || '').padEnd(10, ' ');
	for (let i = 0; i < 10; i += 2) {
		const codigo = texto.slice(i, i + 2).trim().toUpperCase();
		if (codigo.length !== 2 || lista.some((o) => o.codigo === codigo)) continue;
		lista.push({ codigo, descricao: OCORRENCIAS[codigo] || 'Ocorrência não cadastrada no manual' });
	}
	return lista;
}

function ehErro(codigo) {
	return !OCORRENCIAS_OK.has(codigo) && !codigo.startsWith('Z');
}

// PG pago, AG agendado, CA cancelado, ER recusado; null sem ocorrência (ex.: lendo uma remessa)
function situacaoDas(ocorrencias, movimentoItem) {
	const codigos = ocorrencias.map((o) => o.codigo);
	if (!codigos.length) return null;
	if (codigos.includes('00') || codigos.includes('03')) return 'PG';
	if (codigos.some(ehErro)) return 'ER';
	if (codigos.includes('BF') || codigos.includes('02') || movimentoItem === 'C') return 'CA';
	if (codigos.includes('BD') || codigos.includes('BE')) return 'AG';
	return null;
}

function valorLido(texto) {
	const d = String(texto || '').trim();
	return /^\d+$/.test(d) ? Number(d) / 100 : 0;
}

/*
 * Lê um retorno (ou uma remessa) do Sicredi. Aceita LF ou CRLF, linhas com os brancos finais cortados e ignora linhas
 * vazias; linha com mais de 240 posições ou curta demais para ter o segmento vira aviso e é ignorada.
 */
function lerRetorno(conteudo) {
	const resultado = { banco: '', convenio: '', nsa: null, dataGeracao: null, tipo: null, lotes: [], itens: [], avisos: [] };
	const texto = Buffer.isBuffer(conteudo) ? conteudo.toString('latin1') : String(conteudo || '');
	const lotesPorNumero = new Map();
	let ultimo = null;

	texto.split(/\r?\n/).forEach((bruta, indice) => {
		const nLinha = indice + 1;
		const semCr = bruta.replace(/\r$/, '');
		if (!semCr.trim()) return;
		if (semCr.length > TAMANHO) {
			resultado.avisos.push(`Linha ${nLinha} tem ${semCr.length} posições (o registro tem ${TAMANHO}); ignorada.`);
			return;
		}
		if (semCr.trimEnd().length < 14) {
			resultado.avisos.push(`Linha ${nLinha} tem ${semCr.length} posições (o registro tem ${TAMANHO}); ignorada.`);
			return;
		}
		const l = semCr.padEnd(TAMANHO, ' ');
		const pos = (ini, fim) => l.slice(ini - 1, fim);
		const tipoRegistro = pos(8, 8);
		const numLote = Number(pos(4, 7)) || 0;

		if (tipoRegistro === '0') {
			resultado.banco = pos(1, 3);
			resultado.convenio = pos(33, 36).trim();
			resultado.dataGeracao = dataIso(pos(144, 151));
			resultado.nsa = Number(pos(158, 163)) || 0;
			resultado.tipo = pos(143, 143) === '2' ? 'retorno' : 'remessa';
			return;
		}
		if (tipoRegistro === '1') {
			const lote = { lote: numLote, tipoServico: pos(10, 11), formaLancamento: pos(12, 13), ocorrencias: lerOcorrencias(pos(231, 240)) };
			lotesPorNumero.set(numLote, lote);
			resultado.lotes.push(lote);
			ultimo = null;
			return;
		}
		if (tipoRegistro === '5') {
			const lote = lotesPorNumero.get(numLote);
			if (lote) {
				for (const oc of lerOcorrencias(pos(231, 240))) if (!lote.ocorrencias.some((x) => x.codigo === oc.codigo)) lote.ocorrencias.push(oc);
			}
			ultimo = null;
			return;
		}
		if (tipoRegistro === '9') return;
		if (tipoRegistro !== '3') {
			resultado.avisos.push(`Linha ${nLinha}: tipo de registro "${tipoRegistro}" desconhecido; ignorada.`);
			return;
		}

		const segmento = pos(14, 14).toUpperCase();
		const lote = lotesPorNumero.get(numLote);
		const formaLote = lote ? FORMA_DO_LANCAMENTO[lote.formaLancamento] || null : null;
		const cancelamento = pos(15, 15) === '9' || pos(16, 17) === '99';
		const base = (campos) => {
			const item = {
				seuNumero: '', lote: numLote, segmento, forma: formaLote, movimento: cancelamento ? 'C' : 'I',
				valor: 0, data: null, dataReal: null, valorReal: null, codigoBarras: null,
				ocorrencias: lerOcorrencias(pos(231, 240)), situacao: null, autenticacao: null, protocolo: null, documentoBanco: null,
				...campos,
			};
			resultado.itens.push(item);
			ultimo = item;
		};

		if (segmento === 'A') {
			base({
				seuNumero: pos(74, 93).trim(), valor: valorLido(pos(120, 134)), data: dataIso(pos(94, 101)),
				dataReal: dataIso(pos(155, 162)), valorReal: valorLido(pos(163, 177)) || null, documentoBanco: pos(135, 154).trim() || null,
			});
		} else if (segmento === 'J' && pos(15, 15) === ' ' && pos(18, 19) === '52') {
			// J-52: complemento do J anterior (pagador e beneficiário); não tem ocorrências
		} else if (segmento === 'J') {
			base({
				seuNumero: pos(183, 202).trim(), valor: valorLido(pos(153, 167)), data: dataIso(pos(145, 152)),
				codigoBarras: pos(18, 61).trim() || null, documentoBanco: pos(203, 222).trim() || null, forma: formaLote || 'BOLETO',
			});
		} else if (segmento === 'O') {
			base({
				seuNumero: pos(123, 142).trim(), valor: valorLido(pos(108, 122)), data: dataIso(pos(100, 107)),
				codigoBarras: pos(18, 61).trim() || null, documentoBanco: pos(143, 162).trim() || null,
			});
		} else if (segmento === 'N') {
			base({ seuNumero: pos(18, 37).trim(), valor: valorLido(pos(96, 110)), data: dataIso(pos(88, 95)), documentoBanco: pos(38, 57).trim() || null });
		} else if (segmento === 'Z') {
			// Manual ambíguo: a posição do Z não é descrita; associamos ao pagamento anterior do mesmo lote
			if (ultimo && ultimo.lote === numLote) {
				ultimo.autenticacao = pos(15, 78).trim() || null;
				ultimo.protocolo = pos(79, 103).trim() || null;
				for (const oc of lerOcorrencias(pos(231, 240))) if (!ultimo.ocorrencias.some((x) => x.codigo === oc.codigo)) ultimo.ocorrencias.push(oc);
			} else {
				resultado.avisos.push(`Linha ${nLinha}: segmento Z sem pagamento anterior no lote ${numLote}; ignorado.`);
			}
		} else if (segmento !== 'B') {
			resultado.avisos.push(`Linha ${nLinha}: segmento "${segmento}" não tratado; ignorado.`);
		}
	});

	// Situação: pelas ocorrências do pagamento; sem nenhuma, pelas do lote (ex.: HA lote não aceito)
	for (const item of resultado.itens) {
		item.situacao = situacaoDas(item.ocorrencias, item.movimento);
		if (!item.situacao) {
			const lote = lotesPorNumero.get(item.lote);
			if (lote && lote.ocorrencias.some((o) => ehErro(o.codigo))) item.situacao = 'ER';
		}
	}
	return resultado;
}

module.exports = {
	gerarRemessa,
	lerRetorno,
	ErroCnab,
	OCORRENCIAS,
	// Auxiliares exportados para testes e para as telas
	validarRemessa: (opcoes) => validar({ versaoArquivo: '089', versaoLote: '045', ...opcoes }),
	validarChavePix,
	normalizarChavePix,
	cpfValido,
	cnpjValido,
	centavos,
	nomeArquivo,
	textoCnab: alfa,
};
