const { limparTexto } = require('./nfse_dps');
const { cpfValido, cnpjValido } = require('./nfe_payload');

/*
 * Corpo da DC-e (Declaração de Conteúdo eletrônica, modelo 99) para o SysNF, a partir de um faturamento. Módulo puro (sem banco e
 * sem HTTP). Segue o desktop (_Shared/objetos/uDCeUtils.pas, transmitir): série 1, número = código da nota, remetente = empresa da
 * nota, destinatário = cliente com o endereço gravado na nota, itens com descrição, NCM, quantidade e valores, envio pelos
 * Correios. Diferenças, exigidas pelo fisco (Manual da DC-e):
 *   - não vai autXML: o desktop mandava o destinatário, que o fisco recusa (rejeições 495 e 498);
 *   - o valor unitário é recalculado quando não fecha com o total do item (tolerância de 0,01), e o total é a soma dos itens;
 *   - NCM que não tem 2 nem 8 dígitos vai como 00000000.
 * As declarações legais, a chave e o QR Code são do SysNF (docs/dce_modelo99.md de lá).
 */

const SERIE = '1';
const CNPJ_CORREIOS = '34028316000103';
const MAXIMO_ITENS = 999;
const PAIS = { cPais: '1058', xPais: 'BRASIL' };

const num = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();
const so = (v) => String(v ?? '').replace(/\D/g, '');
const cortar = (v, n) => limparTexto(v, n);
const r2 = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100;

/** Itens da declaração: { xProd, NCM, qCom, vUnCom, vProd } já no formato do leiaute. */
function montarItens(itens) {
	return itens.map((i) => {
		const qtd = Number(num(i.quantidade).toFixed(4));
		const total = r2(i.total);
		const unitario = num(i.unitario);
		const fecha = Math.abs(unitario * qtd - total) <= 0.01;
		const ncm = so(i.ncm);
		return { prod: {
			xProd: cortar(i.descricao, 120), NCM: [2, 8].includes(ncm.length) ? ncm : '00000000', qCom: qtd.toFixed(4),
			vUnCom: (fecha || qtd <= 0 ? unitario : total / qtd).toFixed(8), vProd: total.toFixed(2),
		} };
	});
}

const telefone = (v) => { const f = so(v).replace(/^0+/, ''); return f.length >= 7 && f.length <= 12 ? { fone: f } : {}; };

const endereco = (e) => ({
	xLgr: cortar(e.logradouro, 60), nro: cortar(e.numero, 60) || 'S/N', ...(texto(e.complemento) ? { xCpl: cortar(e.complemento, 60) } : {}),
	xBairro: cortar(e.bairro, 60), cMun: so(e.municipio_ibge), xMun: cortar(e.municipio, 60), UF: texto(e.uf).toUpperCase(), CEP: so(e.cep), ...PAIS, ...telefone(e.telefone),
});

/** Pendências do cadastro que impedem a transmissão, todas de uma vez (lista vazia = pode transmitir). */
function conferirDados({ remetente, destinatario, itens }) {
	const erros = [];
	const conferirEndereco = (e, de) => {
		if (cortar(e.logradouro, 60).length < 2) erros.push(`Informe o endereço ${de}.`);
		if (cortar(e.bairro, 60).length < 2) erros.push(`Informe o bairro ${de}.`);
		if (so(e.municipio_ibge).length !== 7) erros.push(`Informe a cidade ${de} (com o código do IBGE).`);
		if (!/^[A-Z]{2}$/.test(texto(e.uf).toUpperCase())) erros.push(`Informe o estado ${de}.`);
		if (so(e.cep).length !== 8) erros.push(`Informe o CEP ${de} com 8 dígitos.`);
	};
	if (!cnpjValido(remetente.documento)) erros.push('O CNPJ da empresa é inválido.');
	if (cortar(remetente.nome, 60).length < 2) erros.push('Informe a razão social da empresa.');
	conferirEndereco(remetente, 'da empresa');
	if (!cpfValido(destinatario.documento) && !cnpjValido(destinatario.documento)) erros.push('O CPF ou CNPJ do destinatário é inválido.');
	if (cortar(destinatario.nome, 60).length < 2) erros.push('Informe o nome do destinatário.');
	conferirEndereco(destinatario, 'do destinatário');
	if (!itens.length) erros.push('O faturamento não tem produtos para declarar.');
	if (itens.length > MAXIMO_ITENS) erros.push(`A declaração aceita até ${MAXIMO_ITENS} itens; este faturamento tem ${itens.length}.`);
	itens.forEach((i) => {
		if (!texto(i.descricao)) erros.push(`Item ${i.item}: produto sem descrição.`);
		if (!(num(i.quantidade) > 0)) erros.push(`Item ${i.item}: quantidade zerada.`);
		if (!(num(i.total) > 0)) erros.push(`Item ${i.item}: valor zerado.`);
	});
	return erros;
}

/** Avisos que não impedem o envio. */
function avisos({ remetente, situacao_nfe: situacaoNfe }) {
	const lista = [];
	const ie = texto(remetente.inscricao).toUpperCase();
	if (so(ie) && !/^0+$/.test(so(ie))) lista.push('A empresa tem inscrição estadual. A DC-e é só para quem não é contribuinte do ICMS: a SEFAZ recusa a do contribuinte (rejeição 812), que emite NF-e.');
	if (texto(situacaoNfe) === 'A') lista.push('Este faturamento já tem nota fiscal eletrônica autorizada: o transporte usa a nota, não a declaração de conteúdo.');
	return lista;
}

/** dados: { codigo, ambiente, remetente, destinatario, itens }. `codigoNumerico` (6 dígitos) entra na chave de acesso. */
function montarCorpo(dados, { emissao, codigoNumerico } = {}) {
	const { remetente, destinatario } = dados;
	const doc = so(destinatario.documento);
	const itens = montarItens(dados.itens);
	const total = itens.reduce((s, i) => s + Math.round(Number(i.prod.vProd) * 100), 0) / 100;
	return {
		empresa_cnpj: so(remetente.documento), ambiente: dados.ambiente, serie: SERIE, numero: String(dados.codigo),
		...(emissao ? { data_emissao: emissao } : {}), ...(codigoNumerico ? { codigo_numerico: codigoNumerico } : {}),
		emit: { xNome: cortar(remetente.nome, 60), enderEmit: endereco(remetente) },
		dest: { [doc.length === 14 ? 'CNPJ' : 'CPF']: doc, xNome: cortar(destinatario.nome, 60), enderDest: endereco(destinatario) },
		det: itens,
		total: { vDC: total.toFixed(2) },
		transp: { modTrans: '0', CNPJTransp: CNPJ_CORREIOS },
	};
}

/** Chave de acesso que o SysNF vai montar: as 8 posições do código são tpEmit 2 (emissor próprio), site 0 e o código numérico. */
function montarChave(corpo) {
	const base = `${corpo.emit.enderEmit.cMun.slice(0, 2)}${corpo.data_emissao.slice(2, 4)}${corpo.data_emissao.slice(5, 7)}${corpo.empresa_cnpj}99${corpo.serie.padStart(3, '0')}${corpo.numero.padStart(9, '0')}120${corpo.codigo_numerico}`;
	let soma = 0;
	let peso = 2;
	for (let i = base.length - 1; i >= 0; i -= 1) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	const resto = soma % 11;
	return base + (resto < 2 ? 0 : 11 - resto);
}

module.exports = { SERIE, CNPJ_CORREIOS, montarItens, conferirDados, avisos, montarCorpo, montarChave };
