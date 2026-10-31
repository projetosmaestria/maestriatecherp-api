// Dados da prévia e do menu "Mais ações" do Gerenciador de faturamentos: NF-e autorizadas e uma cancelada (chave,
// protocolo e XML guardado em xml_fatur), pedidos de origem (pedidos_nf: vendas e compras) e o servidor de e-mail
// fiscal da empresa apontando para um SMTP de teste local (127.0.0.1:2525, sem autenticação).
// Tudo fictício, para os testes e os prints da wiki. Reexecutável (desfaz o que esta etapa gravou).
const u = require('./util');

const SMTP_TESTE = { HOST_EMAIL: '127.0.0.1', PORTA_EMAIL: 2525, AUTENT_EMAIL: 'N', TLS_FISCAL: 'N', NOME_EMAIL: 'Exemplo Materiais - NF-e' };

/** Chave de acesso de 44 dígitos com o dígito verificador (módulo 11), como a da Receita. */
function chave({ cnpj, data, numero, codigo }) {
  const base = `41${data.slice(2, 4)}${data.slice(5, 7)}${cnpj}55001${String(numero).padStart(9, '0')}1${String(codigo).padStart(8, '0').slice(-8)}`;
  let soma = 0; let peso = 2;
  for (let i = base.length - 1; i >= 0; i--) { soma += Number(base[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const resto = soma % 11;
  return base + (resto < 2 ? 0 : 11 - resto);
}

const xmlNfe = (nf, ch, protocolo, empresa) => `<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${ch}" versao="4.00">`
  + `<ide><cUF>41</cUF><natOp>VENDA DE MERCADORIA</natOp><mod>55</mod><serie>1</serie><nNF>${nf.NUMERO_NF}</nNF><dhEmi>${nf.DATA_EMISSAO}T10:00:00-03:00</dhEmi><tpNF>1</tpNF><tpAmb>2</tpAmb></ide>`
  + `<emit><CNPJ>${empresa.cnpj}</CNPJ><xNome>${empresa.nome}</xNome></emit><dest><xNome>${nf.nome}</xNome></dest>`
  + `<total><ICMSTot><vProd>${Number(nf.TOTAL_PRODUTOS).toFixed(2)}</vProd><vNF>${Number(nf.TOTAL_NF).toFixed(2)}</vNF></ICMSTot></total>`
  + `<infAdic><infCpl>Documento fictício gerado para demonstração do SAX Web - sem valor fiscal.</infCpl></infAdic></infNFe></NFe>`
  + `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${ch}</chNFe><dhRecbto>${nf.DATA_EMISSAO}T10:01:00-03:00</dhRecbto><nProt>${protocolo}</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;

const xmlCancelamento = (ch, protocolo, data) => `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><evento><infEvento><chNFe>${ch}</chNFe>`
  + `<tpEvento>110111</tpEvento><detEvento><descEvento>Cancelamento</descEvento><nProt>${protocolo}</nProt><xJust>Pedido digitado em duplicidade (demonstração)</xJust></detEvento></infEvento></evento>`
  + `<retEvento><infEvento><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><dhRegEvento>${data}T15:00:00-03:00</dhRegEvento></infEvento></retEvento></procEventoNFe>`;

async function gerar() {
  const T = u.T;
  // Desfaz a execução anterior (o demo não tem outra origem de xml_fatur/pedidos_nf)
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET SITUACAO_NFE = 'N', CHAVE_NFE = '', PROTOCOLO_NFE = 0, ULT_MOTIVO_NFE = '', DATA_CANCELAMENTO = NULL, DATA_ENVIO_EMAIL_NFE = '0000-00-00'
    WHERE CODIGO IN (SELECT FATUR FROM ${T('principal', 'xml_fatur')})`);
  await u.sql(`DELETE FROM ${T('principal', 'xml_fatur')}`);
  await u.sql(`DELETE FROM ${T('principal', 'pedidos_nf')}`);

  const [empresa] = await u.sql(`SELECT REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '') cnpj, COALESCE(NULLIF(TRIM(RAZAO_SOCIAL), ''), NOME_FANTASIA) nome FROM ${T('principal', 'empresas')} WHERE FILIAL = 1`);
  if (!empresa) return;
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET ? WHERE FILIAL = 1`, [SMTP_TESTE]);

  // NF-e de saída mais recentes (cliente, série própria): 7 autorizadas e 1 cancelada
  const saidas = await u.sql(`SELECT nf.CODIGO, nf.NUMERO_NF, nf.CODIGO_CLI_FOR, nf.TOTAL_PRODUTOS, nf.TOTAL_NF, DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d') DATA_EMISSAO, c.NOME nome
    FROM ${T('principal', 'cad_nf')} nf JOIN ${T('principal', 'transacoes')} t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.ENT_SAI = 'S'
    JOIN ${T('principal', 'series')} s ON s.CODIGO = nf.SERIE AND s.ORIGEM = 'P' AND s.MODELO = '55'
    JOIN ${T('publico', 'cad_clie')} c ON c.CODIGO = nf.CODIGO_CLI_FOR
    WHERE nf.CLI_FOR = 'C' AND nf.FILIAL = 1 AND COALESCE(nf.CANCELADA, 'N') <> 'S' ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 8`);
  const xmls = [];
  for (const [i, nf] of saidas.entries()) {
    const ch = chave({ cnpj: empresa.cnpj, data: nf.DATA_EMISSAO, numero: nf.NUMERO_NF, codigo: 52000000 + nf.CODIGO });
    const protocolo = `141${nf.DATA_EMISSAO.slice(2, 4)}${String(1000000 + nf.CODIGO).padStart(9, '0')}`;
    const cancelada = i === saidas.length - 1;
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET SITUACAO_NFE = ?, CHAVE_NFE = ?, PROTOCOLO_NFE = ?, ULT_MOTIVO_NFE = ?, DATA_CANCELAMENTO = ? WHERE CODIGO = ?`,
      [cancelada ? 'C' : 'A', ch, protocolo, cancelada ? '(135) Evento registrado e vinculado a NF-e' : '(100) Autorizado o uso da NF-e', cancelada ? nf.DATA_EMISSAO : null, nf.CODIGO]);
    xmls.push({ FATUR: nf.CODIGO, XML_NFE: xmlNfe(nf, ch, protocolo, empresa), XML_PED_CANC: cancelada ? xmlCancelamento(ch, protocolo, nf.DATA_EMISSAO) : null, SEQ_CARTA: 0, SINCRONIZADO: 0 });
  }
  await u.inserir('principal', 'xml_fatur', xmls);

  // Pedidos de origem: vendas (cad_orca do mesmo cliente, senão qualquer) e compras (cad_comp do mesmo fornecedor)
  const vinculos = [];
  for (const [i, nf] of saidas.slice(0, 5).entries()) {
    const pedidos = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} ORDER BY CLIENTE = ? DESC, CODIGO DESC LIMIT ?`, [nf.CODIGO_CLI_FOR, i === 0 ? 2 : 1]);
    pedidos.forEach((p) => vinculos.push({ NF: nf.CODIGO, PEDIDO: p.CODIGO, COMP_VEND: 'V', SINCRONIZADO: 0 }));
  }
  const entradas = await u.sql(`SELECT nf.CODIGO, nf.CODIGO_CLI_FOR FROM ${T('principal', 'cad_nf')} nf
    WHERE nf.CLI_FOR = 'F' AND nf.FILIAL = 1 ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 6`);
  for (const nf of entradas) {
    const [p] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_comp')} WHERE FORNECEDOR = ? ORDER BY CODIGO DESC LIMIT 1`, [nf.CODIGO_CLI_FOR]);
    if (p) vinculos.push({ NF: nf.CODIGO, PEDIDO: p.CODIGO, COMP_VEND: 'C', SINCRONIZADO: 0 });
  }
  await u.inserir('principal', 'pedidos_nf', vinculos);
}

module.exports = { gerar };
