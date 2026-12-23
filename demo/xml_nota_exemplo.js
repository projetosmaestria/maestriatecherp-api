/*
 * NF-e fictícia de fornecedor para os testes e o ambiente de demonstração (importação do XML na nota de entrada).
 * Nada aqui é de cliente: emitente, destinatário e produtos são os cadastros inventados do demo.
 *   node demo/xml_nota_exemplo.js [numero] > nota.xml
 */
const r2 = (v) => (Math.round((v + Number.EPSILON) * 100) / 100).toFixed(2);

/** Chave de acesso com o dígito certo. */
function chave({ cnpj, numero, serie = 1, modelo = '55', aamm = '2612', uf = '41' }) {
	const c = `${uf}${aamm}${cnpj}${modelo}${String(serie).padStart(3, '0')}${String(numero).padStart(9, '0')}112345678`;
	let soma = 0; let peso = 2;
	for (let i = 42; i >= 0; i--) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
	return c + (soma % 11 < 2 ? 0 : 11 - (soma % 11));
}

const EMITENTE = {
	cnpj: '42638387000156', nome: 'Distribuidora Norte Paraná de Materiais Ltda', fantasia: 'Distribuidora Norte', ie: '4971665762', uf: 'PR', crt: '3',
	logradouro: 'Rua das Indústrias', numero: '1200', bairro: 'Parque Industrial', cidade: 'Londrina', ibge: '4113700', cep: '86010000', fone: '4333330000',
};
const DESTINATARIO = { cnpj: '11222333000181', nome: 'Exemplo Materiais Ltda' };

/** Itens da demonstração: relacionado pelo código, achado pelo código de barras com unidade nova, lote e produto novo. */
const ITENS = [
	{ codigo: 'NPD-04007', descricao: 'CIMENTO CP II-E 32 50KG', ncm: '25232910', unidade: 'SC', quantidade: 10, unitario: 38, gtin: '7895538851815', icms: { cst: '00', aliquota: 12 }, frete: 20 },
	{ codigo: 'NPD-05100', descricao: 'REFLETOR LED 50W 6500K CX C/ 10', ncm: '94054200', unidade: 'CX', quantidade: 2, unitario: 260, gtin: '7898848631066', icms: { cst: '10', aliquota: 12, mva: 40, aliquotaSt: 19.5 }, frete: 10 },
	{ codigo: 'NPD-06200', descricao: 'SELANTE PU BRANCO 400G', ncm: '32141010', unidade: 'UN', quantidade: 12, unitario: 21.5, desconto: 8, icms: { cst: '20', aliquota: 12, reducao: 33.33 },
		lotes: [{ lote: 'SPU2611A', quantidade: 8, fabricacao: '2026-11-03', validade: '2027-11-03' }, { lote: 'SPU2612B', quantidade: 4, fabricacao: '2026-12-01', validade: '2027-12-01' }] },
	{ codigo: 'NPD-07300', descricao: 'LUMINARIA LED SLIM 24W 6500K', ncm: '94054200', unidade: 'UND', quantidade: 6, unitario: 45.9, gtin: '7891234567895', icms: { cst: '00', aliquota: 12 }, ipi: { cst: '50', aliquota: 5 } },
];

function calcular(i) {
	const total = Number(r2(i.quantidade * i.unitario));
	const liquido = total - (i.desconto || 0) + (i.frete || 0);
	const base = Number(r2(liquido * (1 - (i.icms.reducao || 0) / 100)));
	const icms = Number(r2((base * i.icms.aliquota) / 100));
	const ipi = i.ipi ? Number(r2((total * i.ipi.aliquota) / 100)) : 0;
	const baseSt = i.icms.mva ? Number(r2((liquido + ipi) * (1 + i.icms.mva / 100))) : 0;
	const st = baseSt ? Number(r2((baseSt * i.icms.aliquotaSt) / 100 - icms)) : 0;
	const basePis = Number(r2(liquido - icms));
	return { ...i, total, base, valorIcms: icms, valorIpi: ipi, baseSt, st, basePis, pis: Number(r2(basePis * 0.0165)), cofins: Number(r2(basePis * 0.076)) };
}

function xmlItem(i, n) {
	const { icms } = i;
	const st = icms.cst === '10' ? `<modBCST>4</modBCST><pMVAST>${r2(icms.mva)}</pMVAST><vBCST>${r2(i.baseSt)}</vBCST><pICMSST>${r2(icms.aliquotaSt)}</pICMSST><vICMSST>${r2(i.st)}</vICMSST>` : '';
	return `<det nItem="${n + 1}"><prod><cProd>${i.codigo}</cProd><cEAN>${i.gtin || 'SEM GTIN'}</cEAN><xProd>${i.descricao}</xProd><NCM>${i.ncm}</NCM><CFOP>${i.cfop || (icms.cst === '10' ? '5403' : '5102')}</CFOP><uCom>${i.unidade}</uCom><qCom>${i.quantidade.toFixed(4)}</qCom><vUnCom>${i.unitario.toFixed(4)}</vUnCom><vProd>${r2(i.total)}</vProd><cEANTrib>${i.gtin || 'SEM GTIN'}</cEANTrib><uTrib>${i.unidade}</uTrib><qTrib>${i.quantidade.toFixed(4)}</qTrib><vUnTrib>${i.unitario.toFixed(4)}</vUnTrib>${i.frete ? `<vFrete>${r2(i.frete)}</vFrete>` : ''}${i.desconto ? `<vDesc>${r2(i.desconto)}</vDesc>` : ''}<indTot>1</indTot>${i.pedido ? `<xPed>${i.pedido}</xPed>` : ''}${(i.lotes || []).map((l) => `<rastro><nLote>${l.lote}</nLote><qLote>${l.quantidade.toFixed(3)}</qLote><dFab>${l.fabricacao}</dFab><dVal>${l.validade}</dVal></rastro>`).join('')}</prod><imposto><ICMS><ICMS${icms.cst}><orig>0</orig><CST>${icms.cst}</CST><modBC>3</modBC>${icms.reducao ? `<pRedBC>${icms.reducao}</pRedBC>` : ''}<vBC>${r2(i.base)}</vBC><pICMS>${r2(icms.aliquota)}</pICMS><vICMS>${r2(i.valorIcms)}</vICMS>${st}</ICMS${icms.cst}></ICMS>${i.ipi ? `<IPI><cEnq>999</cEnq><IPITrib><CST>${i.ipi.cst}</CST><vBC>${r2(i.total)}</vBC><pIPI>${r2(i.ipi.aliquota)}</pIPI><vIPI>${r2(i.valorIpi)}</vIPI></IPITrib></IPI>` : ''}<PIS><PISAliq><CST>01</CST><vBC>${r2(i.basePis)}</vBC><pPIS>1.65</pPIS><vPIS>${r2(i.pis)}</vPIS></PISAliq></PIS><COFINS><COFINSAliq><CST>01</CST><vBC>${r2(i.basePis)}</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>${r2(i.cofins)}</vCOFINS></COFINSAliq></COFINS></imposto></det>`;
}

/** Monta o XML autorizado (nfeProc). Aceita trocar emitente, destinatário, itens, parcelas, modelo e situação. */
function montar({ numero = 8123, emissao = '2026-12-18', emitente = {}, destinatario = {}, itens = ITENS, vencimentos = ['2027-01-17', '2027-02-16'], modelo = '55', situacao = '100', observacoes = 'Nota fictícia de demonstração.' } = {}) {
	const e = { ...EMITENTE, ...emitente };
	const d = { ...DESTINATARIO, ...destinatario };
	const linhas = itens.map(calcular);
	const soma = (fn) => Number(r2(linhas.reduce((s, i) => s + (fn(i) || 0), 0)));
	const t = { prod: soma((i) => i.total), frete: soma((i) => i.frete), desc: soma((i) => i.desconto), ipi: soma((i) => i.valorIpi), st: soma((i) => i.st) };
	const total = Number(r2(t.prod + t.frete - t.desc + t.ipi + t.st));
	const c = chave({ cnpj: e.cnpj, numero, modelo });
	const parcela = Math.floor((total * 100) / (vencimentos.length || 1)) / 100;
	const dups = vencimentos.map((v, i) => `<dup><nDup>${String(i + 1).padStart(3, '0')}</nDup><dVenc>${v}</dVenc><vDup>${r2(i === vencimentos.length - 1 ? total - parcela * i : parcela)}</vDup></dup>`).join('');
	return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${c}" versao="4.00"><ide><cUF>41</cUF><natOp>Venda de mercadoria</natOp><mod>${modelo}</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>${emissao}T09:30:00-03:00</dhEmi><tpAmb>1</tpAmb><finNFe>1</finNFe></ide><emit><CNPJ>${e.cnpj}</CNPJ><xNome>${e.nome}</xNome><xFant>${e.fantasia}</xFant><enderEmit><xLgr>${e.logradouro}</xLgr><nro>${e.numero}</nro><xBairro>${e.bairro}</xBairro><cMun>${e.ibge}</cMun><xMun>${e.cidade}</xMun><UF>${e.uf}</UF><CEP>${e.cep}</CEP><cPais>1058</cPais><fone>${e.fone}</fone></enderEmit><IE>${e.ie}</IE><CRT>${e.crt}</CRT></emit><dest><CNPJ>${d.cnpj}</CNPJ><xNome>${d.nome}</xNome></dest>${linhas.map(xmlItem).join('')}<total><ICMSTot><vBC>${r2(soma((i) => i.base))}</vBC><vICMS>${r2(soma((i) => i.valorIcms))}</vICMS><vBCST>${r2(soma((i) => i.baseSt))}</vBCST><vST>${r2(t.st)}</vST><vProd>${r2(t.prod)}</vProd><vFrete>${r2(t.frete)}</vFrete><vSeg>0.00</vSeg><vDesc>${r2(t.desc)}</vDesc><vIPI>${r2(t.ipi)}</vIPI><vPIS>${r2(soma((i) => i.pis))}</vPIS><vCOFINS>${r2(soma((i) => i.cofins))}</vCOFINS><vOutro>0.00</vOutro><vNF>${r2(total)}</vNF></ICMSTot></total><transp><modFrete>0</modFrete><vol><qVol>30</qVol><esp>VOLUMES</esp><pesoL>560.000</pesoL><pesoB>575.000</pesoB></vol></transp>${dups ? `<cobr><fat><nFat>${numero}</nFat><vOrig>${r2(total)}</vOrig><vLiq>${r2(total)}</vLiq></fat>${dups}</cobr>` : ''}<infAdic><infCpl>${observacoes}</infCpl></infAdic></infNFe></NFe><protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${c}</chNFe><dhRecbto>${emissao}T09:31:00-03:00</dhRecbto><nProt>141260000000001</nProt><cStat>${situacao}</cStat></infProt></protNFe></nfeProc>`;
}

module.exports = { montar, chave, ITENS, EMITENTE, DESTINATARIO };
if (require.main === module) process.stdout.write(montar({ numero: Number(process.argv[2]) || 8123 }));
