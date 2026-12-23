const { lerXml, _interno } = require('../../financeiro/faturamento_impostos_xml');
const { chaveValida } = require('../../../utils/leitura_comprovante');
const documentos = require('../../../utils/documentos');

/*
 * Leitura do XML da NF-e do fornecedor para a nota de entrada (entrega 3 da nota de entrada, decisões 6 a 16 de
 * 22/12/2026; docs/nota_entrada/03_importar_xml.md). Pura: recebe o conteúdo do arquivo e devolve a nota em um formato
 * fixo (números como número, datas AAAA-MM-DD, documentos só com dígitos), sem consultar o banco.
 */

/** Erro para o usuário (o arquivo não serve). */
class ErroXml extends Error {
	constructor(message, status = 422) {
		super(message);
		this.status = status;
	}
}

const LIMITE_ITENS = 990;
const { achar, texto, valor } = _interno;
const filho = (no, nome) => (no ? no.filhos.find((f) => f.nome === nome) || null : null);
const filhos = (no, nome) => (no ? no.filhos.filter((f) => f.nome === nome) : []);
const digitos = (v) => String(v || '').replace(/\D/g, '');
const data = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
/** Primeiro filho do grupo (ICMS > ICMS00, PIS > PISAliq...). */
const grupo = (no) => (no && no.filhos.length ? no.filhos[0] : null);
/** Campos numéricos de um nó: { vBC: 10, ... } (ausente = 0). */
const valores = (no, nomes) => Object.fromEntries(nomes.map((n) => [n, valor(no, n)]));

/** GTIN com 8, 12, 13 ou 14 dígitos e o dígito verificador certo; senão '' ("SEM GTIN", zeros...). */
function gtin(v) {
	const c = String(v || '').trim();
	if (!/^(\d{8}|\d{12,14})$/.test(c) || !Number(c)) return '';
	const n = c.split('').map(Number);
	const verificador = n.pop();
	const soma = n.reverse().reduce((s, d, i) => s + d * (i % 2 ? 1 : 3), 0);
	return (10 - (soma % 10)) % 10 === verificador ? c : '';
}

function pessoa(no, endereco) {
	const e = filho(no, endereco);
	return {
		documento: documentos.limpar(texto(no, 'CNPJ') || texto(no, 'CPF')),
		fisica: !!texto(no, 'CPF'), razao_social: texto(no, 'xNome'), nome_fantasia: texto(no, 'xFant'), inscricao: texto(no, 'IE'), email: texto(no, 'email'),
		simples: texto(no, 'CRT') === '1' || texto(no, 'CRT') === '4',
		endereco: {
			logradouro: texto(e, 'xLgr'), numero: texto(e, 'nro'), complemento: texto(e, 'xCpl'), bairro: texto(e, 'xBairro'),
			cidade: texto(e, 'xMun'), codigo_ibge: digitos(texto(e, 'cMun')), uf: texto(e, 'UF').toUpperCase(), cep: digitos(texto(e, 'CEP')),
			telefone: digitos(texto(e, 'fone')), pais: digitos(texto(e, 'cPais')),
		},
	};
}

/** IBS/CBS do item (grupo IBSCBS), no formato do cálculo da API (services/vendas/pedido_impostos.js linhaIbsCbs). */
function ibsCbs(no) {
	const cst = texto(no, 'CST');
	if (!cst) return null;
	const g = filho(no, 'gIBSCBS');
	const parte = (nome, aliquota, valorNome) => {
		const p = filho(g, nome);
		const reducao = valor(p, 'gRed/pRedAliq');
		return {
			aliquota: valor(p, aliquota), reducao, aliquotaEfetiva: reducao ? valor(p, 'gRed/pAliqEfet') : valor(p, aliquota),
			diferimento: valor(p, 'gDif/pDif'), valorDiferido: valor(p, 'gDif/vDif'),
			devolucao: valor(p, 'gDevTrib/vDevTrib') > 0 ? 'S' : 'N', valorDevolvido: valor(p, 'gDevTrib/vDevTrib'), valor: valor(p, valorNome),
		};
	};
	const regular = filho(g, 'gTribRegular');
	return {
		cst, classificacaoTributaria: texto(no, 'cClassTrib'), base: valor(g, 'vBC'),
		ibsEstadual: parte('gIBSUF', 'pIBSUF', 'vIBSUF'), ibsMunicipal: parte('gIBSMun', 'pIBSMun', 'vIBSMun'), cbs: parte('gCBS', 'pCBS', 'vCBS'),
		regular: regular ? {
			cst: texto(regular, 'CSTReg'), classificacaoTributaria: texto(regular, 'cClassTribReg'),
			ibsEstadual: { aliquota: valor(regular, 'pAliqEfetRegIBSUF'), valor: valor(regular, 'vTribRegIBSUF') },
			ibsMunicipal: { aliquota: valor(regular, 'pAliqEfetRegIBSMun'), valor: valor(regular, 'vTribRegIBSMun') },
			cbs: { aliquota: valor(regular, 'pAliqEfetRegCBS'), valor: valor(regular, 'vTribRegCBS') },
		} : {},
	};
}

const CAMPOS_ICMS = ['vBC', 'pRedBC', 'pICMS', 'vICMS', 'pMVAST', 'pRedBCST', 'vBCST', 'pICMSST', 'vICMSST', 'vBCFCP', 'pFCP', 'vFCP', 'vBCFCPST', 'pFCPST',
	'vFCPST', 'pDif', 'vICMSDif', 'vICMSDeson', 'pCredSN', 'vCredICMSSN', 'qBCMonoRet', 'adRemICMSRet', 'vICMSMonoRet'];

function lerItem(det) {
	const p = filho(det, 'prod');
	const imposto = filho(det, 'imposto');
	const icms = grupo(filho(imposto, 'ICMS'));
	const ipi = filho(imposto, 'IPI');
	const ipiTrib = ipi ? filho(ipi, 'IPITrib') || filho(ipi, 'IPINT') : null;
	const pis = grupo(filho(imposto, 'PIS'));
	const cofins = grupo(filho(imposto, 'COFINS'));
	const ii = filho(imposto, 'II');
	return {
		item: Number(det.atributos.nItem) || 0,
		codigo: texto(p, 'cProd'), descricao: texto(p, 'xProd'), ncm: digitos(texto(p, 'NCM')), cest: digitos(texto(p, 'CEST')), cfop: digitos(texto(p, 'CFOP')),
		comercial: { unidade: texto(p, 'uCom'), quantidade: valor(p, 'qCom'), unitario: valor(p, 'vUnCom'), gtin: gtin(texto(p, 'cEAN')) },
		tributavel: { unidade: texto(p, 'uTrib'), quantidade: valor(p, 'qTrib'), unitario: valor(p, 'vUnTrib'), gtin: gtin(texto(p, 'cEANTrib')) },
		total: valor(p, 'vProd'), desconto: valor(p, 'vDesc'), frete: valor(p, 'vFrete'), seguro: valor(p, 'vSeg'), outras: valor(p, 'vOutro'),
		compoe_total: texto(p, 'indTot') !== '0',
		pedido: texto(p, 'xPed'), item_pedido: texto(p, 'nItemPed'), informacoes: texto(det, 'infAdProd'),
		lotes: filhos(p, 'rastro').map((r) => ({
			lote: texto(r, 'nLote'), quantidade: valor(r, 'qLote'), fabricacao: data(texto(r, 'dFab')), validade: data(texto(r, 'dVal')),
		})).filter((l) => l.lote && l.quantidade > 0),
		icms: icms ? { origem: texto(icms, 'orig') || '0', situacao: texto(icms, 'CSOSN') || texto(icms, 'CST'), deduz_desoneracao: texto(icms, 'indDeduzDeson') === '1', ...valores(icms, CAMPOS_ICMS) } : null,
		ipi: ipiTrib ? { cst: texto(ipiTrib, 'CST'), enquadramento: texto(ipi, 'cEnq'), ...valores(ipiTrib, ['vBC', 'pIPI', 'qUnid', 'vUnid', 'vIPI']) } : null,
		pis: pis ? { cst: texto(pis, 'CST'), ...valores(pis, ['vBC', 'pPIS', 'vPIS']) } : null,
		cofins: cofins ? { cst: texto(cofins, 'CST'), ...valores(cofins, ['vBC', 'pCOFINS', 'vCOFINS']) } : null,
		ii: ii ? valores(ii, ['vBC', 'vII']) : null,
		ipi_devolvido: valor(filho(det, 'impostoDevol'), 'IPI/vIPIDevol'),
		ibscbs: ibsCbs(filho(imposto, 'IBSCBS')),
	};
}

const SITUACOES_AUTORIZADA = ['100', '150'];
const SITUACOES_RECUSADAS = { 101: 'cancelada', 151: 'cancelada', 155: 'cancelada', 110: 'denegada', 205: 'denegada', 301: 'denegada', 302: 'denegada', 303: 'denegada' };

/** Lê o XML da NF-e. Lança ErroXml quando o arquivo não pode virar nota de entrada. */
function lerNota(conteudo) {
	let raiz;
	try { raiz = lerXml(conteudo); } catch (e) { throw new ErroXml(e.message); }
	const inf = raiz.nome === 'infNFe' ? raiz : achar(raiz, 'infNFe');
	if (!inf) {
		if (raiz.nome === 'procEventoNFe' || achar(raiz, 'infEvento')) throw new ErroXml('Este é o XML de um evento da nota (cancelamento, carta de correção ou manifestação). Escolha o XML da própria NF-e.');
		if (/cte/i.test(raiz.nome)) throw new ErroXml('Este é o XML de um CT-e. Lance o frete em Conhecimentos de transporte.');
		throw new ErroXml('O arquivo não é o XML de uma NF-e.');
	}
	const ide = filho(inf, 'ide');
	const modelo = texto(ide, 'mod');
	if (modelo !== '55') throw new ErroXml(modelo === '65' ? 'O XML é de uma NFC-e (modelo 65). Só a NF-e (modelo 55) entra por aqui.' : 'O XML não é de uma NF-e modelo 55.');

	const protocolo = achar(raiz, 'infProt');
	const situacao = texto(protocolo, 'cStat');
	if (SITUACOES_RECUSADAS[situacao]) throw new ErroXml(`A NF-e está ${SITUACOES_RECUSADAS[situacao]} na SEFAZ e não pode ser lançada.`);
	const chave = documentos.limpar(texto(protocolo, 'chNFe')) || documentos.limpar(inf.atributos.Id).replace(/^NFE/, '');
	if (/^[0-9A-Z]{44}$/.test(chave) && /[A-Z]/.test(chave)) throw new ErroXml('A chave de acesso tem letras (CNPJ alfanumérico) e ainda não é aceita na nota de entrada. Lance a nota pelo MaestriaTech desktop.');
	if (!chaveValida(chave)) throw new ErroXml('A chave de acesso do XML é inválida.');

	const itens = filhos(inf, 'det').map(lerItem);
	if (!itens.length) throw new ErroXml('O XML não tem produtos.');
	if (itens.length > LIMITE_ITENS) throw new ErroXml(`O XML tem ${itens.length} itens; o limite é ${LIMITE_ITENS}.`);
	const numeros = new Set(itens.map((i) => i.item));
	if (numeros.has(0) || numeros.size !== itens.length) throw new ErroXml('O XML tem itens sem número ou com o número repetido.');

	const totais = filho(filho(inf, 'total'), 'ICMSTot');
	const transp = filho(inf, 'transp');
	const transporta = filho(transp, 'transporta');
	const veiculo = (no) => ({ placa: texto(no, 'placa').toUpperCase().replace(/[^A-Z0-9]/g, ''), uf: texto(no, 'UF').toUpperCase(), rntc: texto(no, 'RNTC') });
	const volumes = filhos(transp, 'vol');
	const somaVolumes = (campo) => volumes.reduce((s, v) => s + valor(v, campo), 0);
	const cobr = filho(inf, 'cobr');
	return {
		chave, modelo, numero: Number(texto(ide, 'nNF')) || 0, serie: texto(ide, 'serie'),
		emissao: data(texto(ide, 'dhEmi') || texto(ide, 'dEmi')), natureza: texto(ide, 'natOp'), finalidade: texto(ide, 'finNFe'),
		autorizada: SITUACOES_AUTORIZADA.includes(situacao), homologacao: texto(ide, 'tpAmb') === '2',
		emitente: pessoa(filho(inf, 'emit'), 'enderEmit'), destinatario: pessoa(filho(inf, 'dest'), 'enderDest'),
		totais: valores(totais, ['vBC', 'vICMS', 'vICMSDeson', 'vFCP', 'vBCST', 'vST', 'vFCPST', 'vProd', 'vFrete', 'vSeg', 'vDesc', 'vII', 'vIPI', 'vIPIDevol', 'vPIS', 'vCOFINS', 'vOutro', 'vNF']),
		itens,
		transporte: {
			modalidade: texto(transp, 'modFrete'),
			transportadora: { documento: documentos.limpar(texto(transporta, 'CNPJ') || texto(transporta, 'CPF')), nome: texto(transporta, 'xNome') },
			veiculo: veiculo(filho(transp, 'veicTransp')), reboques: filhos(transp, 'reboque').slice(0, 2).map(veiculo),
			volumes: { quantidade: somaVolumes('qVol'), especie: texto(volumes[0], 'esp'), marca: texto(volumes[0], 'marca'), numeracao: texto(volumes[0], 'nVol'), peso_liquido: somaVolumes('pesoL'), peso_bruto: somaVolumes('pesoB') },
		},
		parcelas: filhos(cobr, 'dup').map((d, i) => ({ numero: texto(d, 'nDup') || String(i + 1), vencimento: data(texto(d, 'dVenc')), valor: valor(d, 'vDup') })).filter((p) => p.valor > 0),
		observacoes: texto(filho(inf, 'infAdic'), 'infCpl'),
	};
}

module.exports = { lerNota, gtin, ErroXml, LIMITE_ITENS };
