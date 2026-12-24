const fiscal = require('../sped_fiscal/validacao');

/*
 * SPED PIS/COFINS: validação prévia. Devolve { bloqueios, avisos } agrupados por mensagem, com exemplos, como a do SPED
 * Fiscal (services/sped_fiscal/validacao.js). As regras do CST, do CFOP e dos valores estão em regras.js e documentos.js; aqui
 * entram a sincronização do espelho de cada estabelecimento, a chave de acesso, documentos repetidos e os erros do escritor.
 */

const REGISTROS = {
	'0000': 'Empresa', '0100': 'Contador', '0110': 'Regime de apuração', '0140': 'Empresa', '0150': 'Participantes (clientes e fornecedores)', '0190': 'Unidades', '0200': 'Produtos e serviços',
	'0205': 'Produtos e serviços', '0400': 'Transações', '0500': 'Plano de contas', A100: 'Notas de serviço', A170: 'Itens das notas de serviço', C100: 'Notas fiscais', C120: 'Importação',
	C170: 'Itens das notas', C175: 'Resumo da NFC-e', C500: 'Contas de energia, água e gás', C501: 'Contas de energia, água e gás', C505: 'Contas de energia, água e gás', D100: 'Fretes', D101: 'Fretes',
	D105: 'Fretes', D200: 'Conhecimentos emitidos', D500: 'Comunicação e telecomunicação', D501: 'Comunicação e telecomunicação', D505: 'Comunicação e telecomunicação', F010: 'Lançamentos informados', F100: 'Outras receitas e créditos', F120: 'Depreciação',
	F130: 'Imobilizado', F150: 'Estoque de abertura da CBS', F600: 'Retenções', F700: 'Deduções', M100: 'Créditos do mês', M105: 'Créditos do mês', M110: 'Ajustes dos créditos', M200: 'Apuração', M210: 'Apuração', M215: 'Devoluções de venda', M220: 'Ajustes da contribuição',
	M400: 'Receitas sem tributação', M410: 'Receitas sem tributação', M500: 'Créditos do mês', M505: 'Créditos do mês', M510: 'Ajustes dos créditos', M600: 'Apuração', M610: 'Apuração', M615: 'Devoluções de venda',
	M620: 'Ajustes da contribuição', M800: 'Receitas sem tributação', M810: 'Receitas sem tributação', 1100: 'Saldo de créditos', 1300: 'Saldo de retenções', 1500: 'Saldo de créditos', 1700: 'Saldo de retenções', ESPELHO: 'Espelho fiscal', NOTA: 'Notas fiscais',
};
const CHAVES = { C100: 'CHV_NFE', C500: 'CHV_DOCE', D100: 'CHV_CTE' };
const FRASE = /^[A-ZÀ-Ú].*[.]$/; // mensagem já escrita para o usuário

/** Mesmo documento duas vezes no arquivo: o validador recusa. */
const chaveDocumento = (r) => (r.IND_EMIT === '0' ? [r.IND_OPER, '0', r.COD_MOD, r.SER, r.NUM_DOC, r.CHV_NFE] : [r.IND_OPER, r.COD_PART, r.COD_MOD, r.SER, r.NUM_DOC, r.CHV_NFE || r.CHV_CTE || r.CHV_DOCE, r.REG === 'C500' ? r.DT_DOC : '']).join('|');

async function verificar(ctx, r) {
	const bloqueios = new fiscal.Lista(REGISTROS);
	const avisos = new fiscal.Lista(REGISTROS);

	// 1. espelho de cada estabelecimento em dia com o faturamento
	let noEspelho = 0;
	for (const { empresa } of r.dados.estabelecimentos) {
		const p = (ctx.pendentes && ctx.pendentes[empresa.FILIAL]) || await fiscal.pendentesEspelho(empresa.FILIAL, r.dtIni, r.dtFin);
		noEspelho += p.noEspelho + p.notas;
		const partes = [p.notas ? `${p.notas} nota(s)` : '', p.ctes ? `${p.ctes} CT-e` : ''].filter(Boolean).join(' e ');
		if (partes) bloqueios.add('ESPELHO', 'Período não sincronizado: há documentos do faturamento fora do espelho fiscal. Sincronize em Contábil e Escrita > Espelho fiscal antes de gerar.', `empresa ${empresa.FILIAL}: ${partes}`);
	}
	if (!noEspelho) avisos.add('ESPELHO', 'Não há notas no espelho fiscal neste período: o arquivo sai sem documentos.');

	// 2. chaves de acesso, CFOP e documentos repetidos
	const vistos = new Set();
	let est = '';
	let oper = '';
	let doc = '';
	for (const reg of r.registros) {
		if (/^[ACD]010$/.test(reg.REG)) est = reg.CNPJ;
		if (['A100', 'C100', 'C500', 'D100', 'D500'].includes(reg.REG)) {
			doc = `nota ${reg.NUM_DOC}`;
			oper = reg.IND_OPER;
			const campo = CHAVES[reg.REG];
			const eletronica = ['55', '57', '65', '66', '67'].includes(reg.COD_MOD);
			if (campo && eletronica) {
				if (!reg[campo]) bloqueios.add(reg.REG, 'Nota eletrônica sem a chave de acesso ou com a chave incompleta.', doc);
				else if (/^\d{44}$/.test(reg[campo]) && !fiscal.chaveValida(reg[campo])) bloqueios.add(reg.REG, 'Chave de acesso inválida (dígito verificador): corrija a chave na nota.', doc);
			}
			if (reg.IND_OPER !== '1' && !reg.COD_PART) bloqueios.add(reg.REG, 'Documento de entrada sem o fornecedor.', doc);
			const k = `${est}|${reg.REG}|${chaveDocumento(reg)}`;
			if (vistos.has(k)) bloqueios.add(reg.REG, 'Documento repetido no período: o mesmo número, série e participante aparecem mais de uma vez.', doc);
			vistos.add(k);
		}
		if (['C170', 'C175'].includes(reg.REG)) {
			const certos = oper === '0' ? '123' : reg.REG === 'C175' ? '5' : '567';
			if (reg.CFOP && !certos.includes(String(reg.CFOP)[0])) bloqueios.add(reg.REG, oper === '0' ? 'CFOP de saída numa nota de entrada.' : 'CFOP não aceito numa nota de saída.', `${doc}: CFOP ${reg.CFOP}`);
		}
	}

	// 3. avisos e bloqueios do motor
	for (const a of r.avisos) {
		const msg = FRASE.test(a.mensagem) ? a.mensagem : fiscal.traduzir(a);
		const exemplo = msg === a.mensagem ? a.chave : [a.chave, a.mensagem].filter(Boolean).join(': ');
		(fiscal.BLOQUEIA_AVISO.test(a.mensagem) ? bloqueios : avisos).add(a.reg, msg, exemplo);
	}
	for (const b of r.bloqueios) bloqueios.add(b.reg, b.mensagem, b.chave);
	if (r.resumo.fretesSemCredito.length) {
		avisos.add('D100', `${r.resumo.fretesSemCredito.length === 1 ? '1 frete sem PIS/COFINS na nota ficou' : `${r.resumo.fretesSemCredito.length} fretes sem PIS/COFINS na nota ficaram`} de fora. Marque os que dão direito a crédito.`);
	}

	// 4. erros do escritor (o arquivo não passaria no validador)
	for (const e of r.erros) bloqueios.add(e.reg, `Registro ${e.reg}${e.campo ? `, campo ${e.campo}` : ''}: ${e.mensagem}.`, `linha ${e.linha}`);
	return { bloqueios: bloqueios.lista(), avisos: avisos.lista() };
}

/** Monta o arquivo (sem gravar) e confere. ctx = o do motor.gerar. */
async function validar(ctx) {
	const motor = require('./motor');
	const resultado = await motor.gerar(ctx);
	return { ...await verificar(ctx, resultado), resultado };
}

module.exports = { validar, verificar, REGISTROS };
