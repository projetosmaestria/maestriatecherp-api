/*
 * NFS-e fictícia de prestador para os testes e o ambiente de demonstração (importação do XML na nota de entrada), no
 * padrão nacional (montar) e no ABRASF (montarAbrasf). Nada aqui é de cliente.
 *   node demo/xml_nfse_exemplo.js [numero] > nfse.xml            Fixapro (fornecedor 11), com retenções
 *   node demo/xml_nfse_exemplo.js [numero] abrasf > nfse.xml     prestador sem cadastro, no ABRASF
 */
const r2 = (v) => (Math.round((v + Number.EPSILON) * 100) / 100).toFixed(2);

const PRESTADOR = {
	cnpj: '28092334000151', im: '1020304', nome: 'Fixapro Parafusos e Fixadores Ltda', fantasia: 'Fixapro', email: 'fiscal@fixapro.exemplo.com.br', fone: '4333330011',
	logradouro: 'Rua dos Montadores', numero: '455', bairro: 'Parque Industrial', ibge: '4113700', uf: 'PR', cep: '86010100', simples: '1',
};
const PRESTADOR_NOVO = {
	cnpj: '45723174000110', im: '556677', nome: 'Boa Luz Instalações Elétricas Ltda', fantasia: 'Boa Luz', email: 'contato@boaluz.exemplo.com.br', fone: '4333330022',
	logradouro: 'Avenida das Lâmpadas', numero: '88', bairro: 'Centro', ibge: '4113700', uf: 'PR', cep: '86020000', simples: '1',
};
const TOMADOR = { cnpj: '11222333000181', nome: 'Exemplo Materiais Ltda' };
const ALIQUOTAS = { iss: 3, inss: 11, irrf: 1.5, pis: 0.65, cofins: 3, csll: 1 };

/** Valores da nota. retem: impostos descontados do valor a pagar. */
function valores({ valor, desconto = 0, condicionado = 0, aliquotas = {}, retem = ['iss', 'inss', 'irrf', 'pis', 'cofins', 'csll'] }) {
	const a = { ...ALIQUOTAS, ...aliquotas };
	const base = valor - desconto;
	const v = Object.fromEntries(Object.entries(a).map(([k, p]) => [k, k === 'iss' || retem.includes(k) ? Number(r2((base * p) / 100)) : 0]));
	const retido = Number(r2(Object.keys(v).filter((k) => retem.includes(k)).reduce((t, k) => t + v[k], 0)));
	return { a, v, base, retido, liquido: base - condicionado - retido, reteIss: retem.includes('iss') };
}

function montar(o = {}) {
	const {
		numero = 25, emissao = '2026-12-18', prestador = PRESTADOR, tomador = TOMADOR, valor = 2400, desconto = 0, condicionado = 0, ambiente = 1,
		descricao = 'Manutenção predial preventiva, competência dezembro/2026', codigo = '140101', nbs = '120013100', ibscbs = true, csllSomada = false,
	} = o;
	const { a, v, base, retido, liquido, reteIss } = valores({ valor, ...o });
	const chave = `${prestador.ibge}12${prestador.cnpj}${String(numero).padStart(13, '0')}2612${'123456789'}7`;
	const baseIbs = base - v.iss;
	const contribuicoes = v.pis + v.cofins;
	return `<?xml version="1.0" encoding="UTF-8"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01"><infNFSe Id="NFS${chave}"><xLocEmi>Londrina</xLocEmi><xLocPrestacao>Londrina</xLocPrestacao><nNFSe>${numero}</nNFSe><cLocIncid>${prestador.ibge}</cLocIncid><xTribNac>Manutenção</xTribNac><ambGer>2</ambGer><cStat>100</cStat><dhProc>${emissao}T10:20:19-03:00</dhProc><nDFSe>345</nDFSe>`
		+ `<emit><CNPJ>${prestador.cnpj}</CNPJ><IM>${prestador.im}</IM><xNome>${prestador.nome}</xNome><xFant>${prestador.fantasia}</xFant><enderNac><xLgr>${prestador.logradouro}</xLgr><nro>${prestador.numero}</nro><xBairro>${prestador.bairro}</xBairro><cMun>${prestador.ibge}</cMun><UF>${prestador.uf}</UF><CEP>${prestador.cep}</CEP></enderNac><fone>${prestador.fone}</fone><email>${prestador.email}</email></emit>`
		+ `<valores><vBC>${r2(base)}</vBC><pAliqAplic>${r2(a.iss)}</pAliqAplic><vISSQN>${r2(v.iss)}</vISSQN><vTotalRet>${r2(retido)}</vTotalRet><vLiq>${r2(liquido)}</vLiq></valores>`
		+ (ibscbs ? `<IBSCBS><valores><vBC>${r2(baseIbs)}</vBC><uf><pIBSUF>0.10</pIBSUF><pAliqEfetUF>0.10</pAliqEfetUF></uf><mun><pIBSMun>0.00</pIBSMun><pAliqEfetMun>0.00</pAliqEfetMun></mun><fed><pCBS>0.90</pCBS><pAliqEfetCBS>0.90</pAliqEfetCBS></fed></valores><totCIBS><vTotNF>${r2(base)}</vTotNF><gIBS><vIBSTot>${r2(baseIbs * 0.001)}</vIBSTot></gIBS><gCBS><vCBS>${r2(baseIbs * 0.009)}</vCBS></gCBS></totCIBS></IBSCBS>` : '')
		+ `<DPS versao="1.01"><infDPS Id="DPS1"><tpAmb>${ambiente}</tpAmb><dhEmi>${emissao}T10:20:17-03:00</dhEmi><serie>1</serie><nDPS>${numero}</nDPS><dCompet>${emissao}</dCompet><prest><CNPJ>${prestador.cnpj}</CNPJ><regTrib><opSimpNac>${prestador.simples}</opSimpNac><regEspTrib>0</regEspTrib></regTrib></prest><toma><CNPJ>${tomador.cnpj}</CNPJ><xNome>${tomador.nome}</xNome></toma>`
		+ `<serv><locPrest><cLocPrestacao>${prestador.ibge}</cLocPrestacao></locPrest><cServ><cTribNac>${codigo}</cTribNac><xDescServ>${descricao}</xDescServ><cNBS>${nbs}</cNBS></cServ></serv>`
		+ `<valores><vServPrest><vServ>${r2(valor)}</vServ></vServPrest>${desconto || condicionado ? `<vDescCondIncond><vDescIncond>${r2(desconto)}</vDescIncond><vDescCond>${r2(condicionado)}</vDescCond></vDescCondIncond>` : ''}<trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>${reteIss ? 2 : 1}</tpRetISSQN></tribMun>`
		+ `<tribFed>${contribuicoes ? `<piscofins><CST>01</CST><vBCPisCofins>${r2(base)}</vBCPisCofins><pAliqPis>${r2(a.pis)}</pAliqPis><pAliqCofins>${r2(a.cofins)}</pAliqCofins><vPis>${r2(v.pis)}</vPis><vCofins>${r2(v.cofins)}</vCofins><tpRetPisCofins>${v.csll ? 3 : 4}</tpRetPisCofins></piscofins>` : ''}${v.inss ? `<vRetCP>${r2(v.inss)}</vRetCP>` : ''}${v.irrf ? `<vRetIRRF>${r2(v.irrf)}</vRetIRRF>` : ''}${v.csll ? `<vRetCSLL>${r2(csllSomada ? contribuicoes + v.csll : v.csll)}</vRetCSLL>` : ''}</tribFed></trib></valores>`
		+ `${ibscbs ? '<IBSCBS><finNFSe>0</finNFSe><valores><trib><gIBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib></gIBSCBS></trib></valores></IBSCBS>' : ''}</infDPS></DPS></infNFSe></NFSe>`;
}

/** ABRASF 2.x, como as prefeituras com sistema próprio devolvem. */
function montarAbrasf(o = {}) {
	const {
		numero = 202600000000318, emissao = '2026-12-19', prestador = PRESTADOR_NOVO, tomador = TOMADOR, valor = 1850, desconto = 50, retem = [], cancelada = false,
		descricao = 'Instalação elétrica do depósito', item = '07.02', fracao = false,
	} = o;
	const { a, v, base, liquido, reteIss } = valores({ valor, desconto, ...o, retem });
	return `<?xml version="1.0" encoding="UTF-8"?><CompNfse xmlns="http://www.abrasf.org.br/nfse.xsd"><Nfse versao="2.03"><InfNfse Id="N${numero}"><Numero>${numero}</Numero><CodigoVerificacao>BL9K-Q2XT</CodigoVerificacao><DataEmissao>${emissao}T09:00:00</DataEmissao>`
		+ `<ValoresNfse><BaseCalculo>${r2(base)}</BaseCalculo><Aliquota>${fracao ? a.iss / 100 : r2(a.iss)}</Aliquota><ValorIss>${r2(v.iss)}</ValorIss><ValorLiquidoNfse>${r2(liquido)}</ValorLiquidoNfse></ValoresNfse>`
		+ `<PrestadorServico><IdentificacaoPrestador><CpfCnpj><Cnpj>${prestador.cnpj}</Cnpj></CpfCnpj><InscricaoMunicipal>${prestador.im}</InscricaoMunicipal></IdentificacaoPrestador><RazaoSocial>${prestador.nome}</RazaoSocial><NomeFantasia>${prestador.fantasia}</NomeFantasia><Endereco><Endereco>${prestador.logradouro}</Endereco><Numero>${prestador.numero}</Numero><Bairro>${prestador.bairro}</Bairro><CodigoMunicipio>${prestador.ibge}</CodigoMunicipio><Uf>${prestador.uf}</Uf><Cep>${prestador.cep}</Cep></Endereco><Contato><Telefone>${prestador.fone}</Telefone><Email>${prestador.email}</Email></Contato></PrestadorServico>`
		+ `<DeclaracaoPrestacaoServico><InfDeclaracaoPrestacaoServico><Competencia>${emissao}</Competencia><Servico><Valores><ValorServicos>${r2(valor)}</ValorServicos><ValorPis>${r2(v.pis)}</ValorPis><ValorCofins>${r2(v.cofins)}</ValorCofins><ValorInss>${r2(v.inss)}</ValorInss><ValorIr>${r2(v.irrf)}</ValorIr><ValorCsll>${r2(v.csll)}</ValorCsll><ValorIss>${r2(v.iss)}</ValorIss><DescontoIncondicionado>${r2(desconto)}</DescontoIncondicionado></Valores><IssRetido>${reteIss ? 1 : 2}</IssRetido><ItemListaServico>${item}</ItemListaServico><Discriminacao>${descricao}</Discriminacao><CodigoMunicipio>${prestador.ibge}</CodigoMunicipio></Servico>`
		+ `<Prestador><CpfCnpj><Cnpj>${prestador.cnpj}</Cnpj></CpfCnpj></Prestador><Tomador><IdentificacaoTomador><CpfCnpj><Cnpj>${tomador.cnpj}</Cnpj></CpfCnpj></IdentificacaoTomador><RazaoSocial>${tomador.nome}</RazaoSocial></Tomador><OptanteSimplesNacional>2</OptanteSimplesNacional></InfDeclaracaoPrestacaoServico></DeclaracaoPrestacaoServico></InfNfse></Nfse>${cancelada ? '<NfseCancelamento><Confirmacao/></NfseCancelamento>' : ''}</CompNfse>`;
}

module.exports = { montar, montarAbrasf, PRESTADOR, PRESTADOR_NOVO, TOMADOR };

if (require.main === module) {
	const numero = Number(process.argv[2]) || undefined;
	process.stdout.write(process.argv[3] === 'abrasf' ? montarAbrasf({ numero }) : montar({ numero }));
}
