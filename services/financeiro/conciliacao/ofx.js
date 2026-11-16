/*
 * Leitura do arquivo OFX (SGML ou XML) para a conciliação bancária, sem banco. Regras do desktop
 * (ofxreader.pas / uProcessaArquivoExtratoBanco.pas), com as correções do SAX Web:
 *   - TRNTYPE CREDIT/DEP/0 = entrada, DEBIT/XFER/1 = saída; valor negativo é sempre saída;
 *   - nada some por "assinatura" (data + valor + texto): dois Pix iguais no mesmo dia são duas linhas;
 *   - a chave de cada transação é o FITID; FITID repetido dentro do arquivo ganha "#2", "#3"...; transação sem FITID
 *     ganha uma chave estável (data, valor, tipo, texto e a ordem entre as iguais), para reimportar o mesmo arquivo
 *     ou um período sobreposto não duplicar;
 *   - CPF/CNPJ da contraparte quando o texto traz 11 ou 14 dígitos (Pix, TED, DOC).
 */

const CREDITOS = new Set(['CREDIT', 'DEP', '0', 'INT', 'DIV', 'DIRECTDEP']);
const DEBITOS = new Set(['DEBIT', 'XFER', '1', 'PAYMENT', 'CHECK', 'ATM', 'POS', 'FEE', 'SRVCHG', 'DIRECTDEBIT', 'REPEATPMT', 'CASH']);

function tag(nome, bloco) {
	if (!bloco) return '';
	const m = bloco.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, 'i'));
	return m ? m[1].trim() : '';
}

/** AAAAMMDD[HHMMSS[.xxx][TZ]] -> AAAA-MM-DD ('' se inválida). */
function data(bruta) {
	const d = String(bruta || '').replace(/\D/g, '').slice(0, 8);
	if (d.length < 8) return '';
	const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
	return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? '' : iso;
}

/** Número do OFX (ponto ou vírgula decimal). */
function numero(bruto) {
	let t = String(bruto || '').trim().replace(/\s/g, '');
	if (!t) return NaN;
	if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
	else t = t.replace(',', '.');
	return Number(t);
}

/** CPF/CNPJ (só dígitos) citado no texto da transação, ou ''. */
function documentoNoTexto(texto) {
	const t = String(texto || '');
	const cnpj = t.match(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/);
	if (cnpj) return cnpj[0].replace(/\D/g, '');
	const cpf = t.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/);
	return cpf ? cpf[0].replace(/\D/g, '') : '';
}

/** Entrada (C) ou saída (D) pelo tipo e pelo sinal. */
function lado(tipo, valor) {
	if (valor < 0) return 'D';
	const t = String(tipo || '').trim().toUpperCase();
	if (DEBITOS.has(t)) return 'D';
	if (CREDITOS.has(t)) return 'C';
	return 'C';
}

const limpar = (t) => String(t || '').replace(/\s+/g, ' ').trim();

/**
 * Lê o conteúdo do OFX (extrato de conta, STMTRS, ou fatura de cartão, CCSTMTRS). Devolve { cartao, banco, agencia, conta, inicio, fim, saldo (contábil, LEDGERBAL) e disponivel (AVAILBAL): { valor, data } | null, transacoes }
 * com cada transação { chave, fitid, tipo: 'C'|'D', data, valor (positivo), descricao, documento, cnpjCpf }.
 * Lança Error quando o conteúdo não é um extrato.
 */
function ler(conteudo) {
	if (!conteudo || typeof conteudo !== 'string' || !/<OFX>/i.test(conteudo)) throw new Error('O arquivo não é um extrato OFX.');
	const blocos = [];
	const re = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>)|(?=<\/BANKTRANLIST>))/gi;
	let m;
	while ((m = re.exec(conteudo)) !== null) blocos.push(m[1]);

	const vistosFitid = new Map();
	const vistosSemId = new Map();
	const transacoes = [];
	for (const bloco of blocos) {
		const bruto = numero(tag('TRNAMT', bloco));
		const dia = data(tag('DTPOSTED', bloco));
		if (Number.isNaN(bruto) || !dia) continue;
		const valor = Math.round(Math.abs(bruto) * 100) / 100;
		if (!valor) continue;
		const tipo = lado(tag('TRNTYPE', bloco), bruto);
		const descricao = limpar(tag('MEMO', bloco) || tag('NAME', bloco)) || 'Lançamento bancário';
		const documento = limpar(tag('CHECKNUM', bloco) || tag('CHKNUM', bloco) || tag('REFNUM', bloco)).slice(0, 15);
		const fitid = limpar(tag('FITID', bloco));
		let chave;
		if (fitid) {
			const n = (vistosFitid.get(fitid) || 0) + 1;
			vistosFitid.set(fitid, n);
			chave = n === 1 ? fitid : `${fitid}#${n}`;
		} else {
			const base = `SEMID|${dia}|${valor.toFixed(2)}|${tipo}|${descricao.toUpperCase().slice(0, 60)}`;
			const n = (vistosSemId.get(base) || 0) + 1;
			vistosSemId.set(base, n);
			chave = `${base}|${n}`;
		}
		transacoes.push({ chave: chave.slice(0, 120), fitid, tipo, data: dia, valor, descricao: descricao.slice(0, 255), documento, cnpjCpf: documentoNoTexto(descricao) });
	}
	if (!transacoes.length) throw new Error('Nenhuma transação encontrada no arquivo OFX.');

	const datas = transacoes.map((t) => t.data).sort();
	// Saldo contábil (LEDGERBAL) e disponível (AVAILBAL), no fim do dia DTASOF
	const saldoDo = (bloco) => {
		const trecho = (conteudo.match(new RegExp(`<${bloco}>([\\s\\S]*?)(?:<\\/${bloco}>|<LEDGERBAL>|<AVAILBAL>|<\\/STMTRS>|<\\/CCSTMTRS>)`, 'i')) || [])[1];
		if (!trecho) return null;
		const v = numero(tag('BALAMT', trecho));
		return Number.isNaN(v) ? null : { valor: Math.round(v * 100) / 100, data: data(tag('DTASOF', trecho)) || datas[datas.length - 1] };
	};
	return {
		// Fatura de cartão de crédito (CREDITCARDMSGSRSV1 / CCSTMTRS, conta em CCACCTFROM): débito = compra, crédito = pagamento/estorno
		cartao: /<CCSTMTRS>/i.test(conteudo),
		banco: tag('BANKID', conteudo),
		agencia: tag('BRANCHID', conteudo),
		conta: tag('ACCTID', conteudo),
		inicio: data(tag('DTSTART', conteudo)) || datas[0],
		fim: data(tag('DTEND', conteudo)) || datas[datas.length - 1],
		saldo: saldoDo('LEDGERBAL'),
		disponivel: saldoDo('AVAILBAL'),
		transacoes,
	};
}

/** Só os dígitos da conta, sem zeros à esquerda (comparação do desktop: ACCTID sem espaço, "-" e "."). */
const digitosConta = (t) => String(t || '').replace(/\D/g, '').replace(/^0+/, '');
/** Código do banco com 3 dígitos (os 3 últimos do BANKID, como o desktop). */
const codigoBanco = (t) => { const d = String(t || '').replace(/\D/g, ''); return d ? d.slice(-3).padStart(3, '0') : ''; };

module.exports = { ler, data, numero, lado, documentoNoTexto, digitosConta, codigoBanco };
