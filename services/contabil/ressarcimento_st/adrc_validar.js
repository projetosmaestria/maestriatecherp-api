const { cnpjValido, cpfValido } = require('../../sped_fiscal/bloco0');
const { digitoChave } = require('../espelho_fiscal_auditoria');
const { UF_IBGE } = require('../../vendas/mdfe_tabelas');
const { r2, n } = require('./regras');
const { ALIQUOTA_FECOP, r3 } = require('./regras_pr');
const { VERSAO, LEIAUTE, ANTES, ACEITOS, partesDoTipo } = require('./adrc_leiaute');

/*
 * Confere o texto do ADRC-ST com as regras de validação do manual 1.6 (seção 6), antes do envio: a Receita não oferece
 * validador para baixar. Lê o arquivo pronto, sem usar nada de quem o montou. Ficam de fora as regras que dependem dos
 * sistemas da Receita (cadastro, situação da NF-e, arquivo já enviado). regra = código no manual.
 */

const UFS = new Set(Object.values(UF_IBGE));
const ALIQUOTAS = [7, 12, 18, 25, 29]; // B14-10
// Devoluções: as mesmas terminações na entrada (1 e 2) e na saída (5 e 6), menos o grupo 504 a 506, que só é devolução na entrada
const DEVOLUCAO = /^([1256](20[1-4]|208|209|21[0-6]|41[0-3]|503|553|555|556|66[0-2]|918|919)|[12]50[4-6])$/;
const ZONA_FRANCA = ['6109', '6110'];
const NOTAS = ['1110', '1120', '1310', '1320'];
const DICAS = { CEST: ' (informe no cadastro do produto)', NCM: ' (informe no cadastro do produto)', IE: ' (confira no cadastro da empresa)', CHAVE: ' (só NF-e entra no arquivo)' };
const TOLERANCIA = 0.0101; // R$ 0,01, com folga para a conta em ponto flutuante

/** Inscrição estadual do PR: 8 algarismos e 2 dígitos verificadores (módulo 11). */
function iePrValida(ie) {
	if (!/^\d{10}$/.test(ie) || /^0+$/.test(ie)) return false;
	const digito = (base, pesos) => { const r = 11 - (pesos.reduce((s, p, i) => s + p * Number(base[i]), 0) % 11); return r >= 10 ? 0 : r; };
	return digito(ie, [3, 2, 7, 6, 5, 4, 3, 2]) === Number(ie[8]) && digito(ie, [4, 3, 2, 7, 6, 5, 4, 3, 2]) === Number(ie[9]);
}

function problemaDoCampo(texto, tipo, obrigatorio) {
	if (texto === '') return obrigatorio ? 'não preenchido' : '';
	const { letra, tamanho, casas, exato } = partesDoTipo(tipo);
	if (letra === 'C') {
		if (texto !== texto.trim()) return 'com espaço no início ou no fim';
		if (exato ? texto.length !== tamanho : texto.length > tamanho) return `com ${texto.length} caracteres (são ${tamanho})`;
		return [...texto].every((c) => ACEITOS.has(c)) ? '' : 'com caractere não aceito';
	}
	if (letra === 'D') {
		const [, d, m, a] = /^(\d{2})(\d{2})(\d{4})$/.exec(texto) || [];
		const data = new Date(Date.UTC(Number(a), Number(m) - 1, Number(d)));
		return a && data.getUTCDate() === Number(d) && data.getUTCMonth() === Number(m) - 1 ? '' : 'com data inválida';
	}
	if (letra === 'M') return /^(0[1-9]|1[0-2])\d{4}$/.test(texto) ? '' : 'com mês inválido';
	if (exato) return new RegExp(`^\\d{${tamanho}}$`).test(texto) ? '' : `inválido (são ${tamanho} algarismos)`;
	return new RegExp(`^\\d{1,${tamanho}}${casas ? `(,\\d{1,${casas}})?` : ''}$`).test(texto) ? '' : 'com valor inválido';
}

const numero = (t) => n(String(t || '0').replace(',', '.'));
const perto = (a, b) => Math.abs(a - b) <= TOLERANCIA;
const igual = (a, b) => Math.abs(a - b) < 0.0005;
const mesDe = (ddmmaaaa) => `${ddmmaaaa.slice(4)}${ddmmaaaa.slice(2, 4)}`; // AAAAMM
const dia = (ddmmaaaa) => mesDe(ddmmaaaa) + ddmmaaaa.slice(0, 2);

/** hoje = 'AAAA-MM-DD'. Devolve [{ linha, registro, regra, mensagem }], na ordem do arquivo. */
function validar(texto, { hoje = new Date().toISOString().slice(0, 10) } = {}) {
	const erros = [];
	const avisar = (r, regra, mensagem) => erros.push({ linha: r.linha, registro: r.REG, regra, mensagem: `${r.contexto ? `${r.contexto}: ` : ''}${mensagem}` });

	const brutas = texto.split('\r\n');
	if (brutas.pop() !== '' || /[\r\n]/.test(brutas.join(''))) avisar({ linha: brutas.length, REG: '' }, '3', 'as linhas têm de terminar com CR e LF');
	const registros = [];
	let produto = '';
	brutas.forEach((bruta, i) => {
		const [REG, ...valores] = bruta.split('|');
		const r = { REG, linha: i + 1 };
		const campos = LEIAUTE[REG];
		if (!campos) { avisar(r, '4.2', `registro "${REG}" não previsto`); return; }
		if (valores.length !== campos.length) { avisar(r, `${REG}`, `são ${campos.length + 1} campos e há ${valores.length + 1}`); return; }
		campos.forEach(([campo], k) => { r[campo] = valores[k]; });
		if (REG === '1000') produto = `Produto ${r.COD_ITEM}`;
		if (/^1[0-3]/.test(REG)) r.contexto = r.N_NF ? `${produto}, nota ${r.N_NF}, item ${r.N_ITEM}` : produto;
		campos.forEach(([campo, tipo, obrigatorio]) => { const p = problemaDoCampo(r[campo], tipo, obrigatorio); if (p) avisar(r, 'formato', `campo ${campo} ${p}${DICAS[campo] || ''}`); });
		registros.push(r);
	});
	registros.forEach((r, i) => { if (!ANTES[r.REG].includes(i ? registros[i - 1].REG : null)) avisar(r, '4.2', `registro ${r.REG} fora de ordem${i ? ` (depois do ${registros[i - 1].REG})` : ''}`); });
	const ultimo = registros[registros.length - 1];
	if (!ultimo || ultimo.REG !== '9999') avisar(ultimo || { linha: 0, REG: '' }, '4.2', 'o arquivo não termina com o registro 9999');
	// Com a estrutura ou o formato errado, as contas só repetiriam o mesmo problema
	if (erros.length) return erros;

	const [abertura] = registros;
	const referencia = `${abertura.MES_ANO.slice(2)}${abertura.MES_ANO.slice(0, 2)}`;
	if (abertura.COD_VERSAO !== VERSAO) avisar(abertura, 'A02-10', `versão ${abertura.COD_VERSAO} do leiaute (a atual é ${VERSAO})`);
	if (referencia > hoje.slice(0, 7).replace('-', '') || referencia < '201610') avisar(abertura, 'A03-10', 'mês de referência no futuro ou anterior a 10/2016');
	if (!cnpjValido(abertura.CNPJ)) avisar(abertura, 'A04-10', 'CNPJ da empresa inválido');
	if (!iePrValida(abertura.IE)) avisar(abertura, 'A05-10', 'inscrição estadual da empresa inválida para o Paraná');
	if (!['0', '1'].includes(abertura.CD_FIN)) avisar(abertura, 'A07-10', 'finalidade inválida');
	if (abertura.OPCAO_R1300 !== '0') avisar(abertura, 'A12-10', 'só a recuperação em conta gráfica (0) é atendida');
	for (const campo of ['OPCAO_R1200', 'OPCAO_R1400', 'OPCAO_R1500']) if (abertura[campo] !== '') avisar(abertura, 'A11-10', `${campo} preenchido sem o registro dele`);

	const documentos = new Map(); // chave + item não se repetem no arquivo inteiro
	for (const r of registros.filter((x) => NOTAS.includes(x.REG))) {
		const id = `${r.CHAVE}|${Number(r.N_ITEM)}`;
		if (documentos.has(id)) avisar(r, 'A99-10', `o mesmo item da nota já está na linha ${documentos.get(id)}`);
		else documentos.set(id, r.linha);
		conferirNota(r, { abertura, referencia, avisar });
	}

	const codigos = new Set();
	const inicios = registros.flatMap((r, i) => (r.REG === '1000' ? [i] : []));
	const fim = registros.findIndex((r) => r.REG === '1999');
	const totais = { recuperar: 0, fecop: 0 };
	inicios.forEach((inicio, k) => {
		const doProduto = registros.slice(inicio, inicios[k + 1] || fim);
		if (codigos.has(doProduto[0].COD_ITEM)) avisar(doProduto[0], 'B03-20', 'código do produto repetido');
		codigos.add(doProduto[0].COD_ITEM);
		conferirProduto(doProduto, avisar);
		const t = doProduto.find((r) => r.REG === '1300');
		totais.recuperar += numero(t.APUR_ICMSST_RECUPERAR_RESSARCIR);
		totais.fecop += numero(t.APUR_FECOP_RESSARCIR);
	});

	const encerramento = registros[fim];
	if (Number(encerramento.QTD_LIN) !== encerramento.linha) avisar(encerramento, 'R02-10', `quantidade de linhas ${encerramento.QTD_LIN} diferente de ${encerramento.linha}`);
	if (Number(ultimo.QTD_LIN) !== ultimo.linha) avisar(ultimo, 'Z02-10', `quantidade de linhas ${ultimo.QTD_LIN} diferente de ${ultimo.linha}`);
	const apuracao = registros.find((r) => r.REG === '9000');
	if (!igual(numero(apuracao.REG1300_ICMSST_RECUPERAR_RESSARCIR), r2(totais.recuperar))) avisar(apuracao, 'X04-10', 'total a recuperar diferente da soma dos produtos');
	if (!igual(numero(apuracao.REG9000_FECOP_RESSARCIR), r2(totais.fecop))) avisar(apuracao, 'X07-10', 'total do Fecop diferente da soma dos produtos');
	return erros.sort((a, b) => a.linha - b.linha);
}

/** Regras de cada nota (E, Ed, I e Id). */
function conferirNota(r, { abertura, referencia, avisar }) {
	const compra = r.REG === '1110';
	const venda = r.REG === '1310';
	const destinatario = r.CNPJ_DEST || r.CNPJ_CPF_DEST;
	const chaveValida = (chave) => digitoChave(chave.slice(0, 43)) === Number(chave[43]);
	if (!chaveValida(r.CHAVE)) avisar(r, compra ? 'E05-10' : 'I04-10', 'chave de acesso com dígito verificador errado');
	if (r.CHAVE.slice(20, 22) !== '55') avisar(r, compra ? 'E05-20' : 'I04-20', 'a nota não é NF-e modelo 55');
	if (Number(r.CHAVE.slice(25, 34)) !== Number(r.N_NF)) avisar(r, compra ? 'E06-10' : 'I05-10', 'número da nota diferente do que está na chave');
	if (r.CHAVE.slice(2, 6) !== mesDe(r.DT_DOC).slice(2)) avisar(r, compra ? 'E02-30' : 'I02-30', 'mês da emissão diferente do que está na chave');
	if (compra || r.REG === '1120') {
		if (mesDe(r.DT_DOC) > referencia) avisar(r, 'E02-10', 'nota emitida depois do mês do arquivo');
	} else if (mesDe(r.DT_DOC) !== referencia) avisar(r, 'I02-10', 'nota emitida fora do mês do arquivo');
	if (!cnpjValido(r.CNPJ_EMIT)) avisar(r, compra ? 'E07-10' : 'I06-10', 'CNPJ do emitente inválido');
	if (!UFS.has(r.UF_EMIT)) avisar(r, compra ? 'E08-10' : 'I07-10', 'UF do emitente inválida');
	if (!cnpjValido(destinatario) && !(r.CNPJ_CPF_DEST && cpfValido(destinatario))) avisar(r, compra ? 'E09-10' : 'I08-10', 'CNPJ ou CPF do destinatário inválido');
	if (compra && destinatario !== abertura.CNPJ) avisar(r, 'E09-20', 'o destinatário da compra não é a empresa');
	if (venda && r.UF_EMIT !== 'PR') avisar(r, 'I07-10', 'o emitente da venda não é do PR');
	if ((compra || r.REG === '1320') && r.UF_DEST !== 'PR') avisar(r, compra ? 'E10-10' : 'I09d-10', 'o destinatário não é do PR');
	if (!UFS.has(r.UF_DEST)) avisar(r, 'I09-10', 'UF do destinatário inválida');
	if (!/^[12356]\d{3}$/.test(r.CFOP) || r.CFOP.slice(1) === '000') avisar(r, compra ? 'E11-10' : 'I10-10', `CFOP ${r.CFOP} inválido`);
	else if (compra || venda) {
		if (DEVOLUCAO.test(r.CFOP)) avisar(r, compra ? 'E11-20' : 'I10-30', `CFOP ${r.CFOP} é de devolução`);
		if (venda && r.CFOP[0] !== '6') avisar(r, 'I10-20', `CFOP ${r.CFOP} não é de saída para outro estado`);
	} else if (!DEVOLUCAO.test(r.CFOP)) avisar(r, r.REG === '1120' ? 'E10d-20' : 'I10d-20', `CFOP ${r.CFOP} não é de devolução`);
	if (compra && !['1', '2', '3'].includes(r.COD_RESP_RET)) avisar(r, 'E03-10', 'responsável pela retenção inválido');
	if (venda && !(numero(r.VL_ICMS_EFET) > 0) && !ZONA_FRANCA.includes(r.CFOP)) avisar(r, 'I15-10', 'venda sem o ICMS destacado');
	if (r.CHAVE_REF && !chaveValida(r.CHAVE_REF)) avisar(r, r.REG === '1120' ? 'E17d-10' : 'I17d-10', 'chave da nota de origem com dígito verificador errado');
}

/** Totalizadores, ordem e referências de um produto (B, D, H). */
function conferirProduto(registros, avisar) {
	const um = (reg) => registros.find((r) => r.REG === reg);
	const varios = (reg) => registros.filter((r) => r.REG === reg);
	const soma = (reg, campo) => varios(reg).reduce((t, r) => t + numero(r[campo]), 0);
	const conferir = (r, regra, campo, esperado, tolera = false) => {
		if (!(tolera ? perto : igual)(numero(r[campo]), esperado)) avisar(r, regra, `campo ${campo} é ${r[campo]} e a conta dá ${String(esperado).replace('.', ',')}`);
	};
	const [item, entradas, saidas] = [um('1000'), um('1100'), um('1300')];
	if (/^0+$/.test(item.NCM)) avisar(item, 'B06-10', 'NCM inválido');
	if (/^0+$/.test(item.CEST)) avisar(item, 'B07-10', 'CEST inválido');
	if (item.IND_FECOP === '1' ? numero(item.ALIQ_FECOP) !== ALIQUOTA_FECOP : item.ALIQ_FECOP !== '') avisar(item, 'B11-10', 'alíquota do Fecop inválida');
	if (!(numero(item.ALIQ_ICMS_ITEM) > 0)) avisar(item, 'B10', 'produto sem a alíquota interna');
	if (numero(item.QTD_TOT_ENTRADA) < numero(item.QTD_TOT_SAIDA)) avisar(item, 'B13-20', 'quantidade vendida maior que a comprada');
	conferir(item, 'B12-10', 'QTD_TOT_ENTRADA', numero(entradas.QTD_TOT_ENTRADA));
	conferir(item, 'B13-10', 'QTD_TOT_SAIDA', numero(saidas.QTD_TOT_SAIDA));

	const quantidade = r3(soma('1110', 'QTD_ENTRADA') - soma('1120', 'QTD_DEVOLVIDA'));
	const base = r2(soma('1110', 'VL_BC_ICMS_ST') - soma('1120', 'VL_BC_ICMS_ST'));
	const suportado = r2(soma('1110', 'VL_ICMS_SUPORT_ENTR') - soma('1120', 'VL_ICMS_SUPORT_ENTR'));
	const porUnidade = (v) => (quantidade > 0 ? r2(v / quantidade) : 0);
	conferir(entradas, 'D02-10', 'QTD_TOT_ENTRADA', quantidade);
	conferir(entradas, 'D03-10', 'MENOR_VL_UNIT_ITEM', Math.min(...varios('1110').map((r) => numero(r.VL_UNIT_ITEM))));
	conferir(entradas, 'D04-10', 'VL_BC_ICMSST_UNIT_MED', porUnidade(base), true);
	conferir(entradas, 'D05-10', 'VL_TOT_ICMS_SUPORT_ENTR', suportado);
	conferir(entradas, 'D06-10', 'VL_UNIT_MED_ICMS_SUPORT_ENTR', porUnidade(suportado), true);

	const vendida = numero(saidas.QTD_TOT_SAIDA);
	conferir(saidas, 'H02-10', 'QTD_TOT_SAIDA', r3(soma('1310', 'QTD_SAIDA') - soma('1320', 'QTD_DEVOLVIDA')));
	conferir(saidas, 'H03-10', 'VL_TOT_ICMS_EFETIVO', r2(soma('1310', 'VL_ICMS_EFET') - soma('1320', 'VL_ICMS_EFET')));
	conferir(saidas, 'H04-10', 'VL_CONFRONTO_ICMS_ENTRADA', r2(vendida * numero(entradas.VL_UNIT_MED_ICMS_SUPORT_ENTR)), true);
	conferir(saidas, 'H05-10', 'RESULT_RECUPERAR_RESSARCIR', numero(saidas.VL_CONFRONTO_ICMS_ENTRADA));
	conferir(saidas, 'H07-10', 'APUR_FECOP_RESSARCIR', r2(((numero(entradas.VL_BC_ICMSST_UNIT_MED) * numero(item.ALIQ_FECOP)) / 100) * vendida), true);
	conferir(saidas, 'H06-10', 'APUR_ICMSST_RECUPERAR_RESSARCIR', r2(numero(saidas.RESULT_RECUPERAR_RESSARCIR) - numero(saidas.APUR_FECOP_RESSARCIR)));

	for (const [reg, regra] of [['1110', 'E02-20'], ['1120', 'E02d-20'], ['1310', 'I02-20'], ['1320', 'I02d-20']]) {
		varios(reg).forEach((r, i, lista) => { if (i && dia(lista[i - 1].DT_DOC) > dia(r.DT_DOC)) avisar(r, regra, 'notas fora da ordem da data de emissão'); });
	}
	for (const r of registros) if (r.UNID_ITEM !== undefined && r.UNID_ITEM !== item.UNID_ITEM) avisar(r, 'E13-10', `unidade ${r.UNID_ITEM} diferente da do produto (${item.UNID_ITEM})`);
	for (const [devolucao, origem, regra] of [['1120', '1110', 'E18d-40'], ['1320', '1310', 'I18d-40']]) {
		const declaradas = new Set(varios(origem).map((r) => `${r.CHAVE}|${Number(r.N_ITEM)}`));
		for (const r of varios(devolucao)) if (!declaradas.has(`${r.CHAVE_REF}|${Number(r.N_ITEM_REF)}`)) avisar(r, regra, 'a nota de origem da devolução não está no arquivo');
	}
	for (const g of varios('1115')) {
		if (!['1', '2'].includes(g.TP_GUIA)) avisar(g, 'E02a', 'tipo da guia inválido');
		if (dia(g.DT_PAG) < dia(g.DT_DOC)) avisar(g, 'E05a-10', 'guia paga antes da emissão');
	}
}

module.exports = { validar, iePrValida, ALIQUOTAS, DEVOLUCAO };
