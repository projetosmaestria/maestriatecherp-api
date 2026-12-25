// Pacote mensal de XML (Contábil > Tela inicial > Pacote do mês): cartas de correção fictícias em duas NF-e autorizadas da
// empresa 1 no mês atual, para a pasta "Cartas de correcao" do pacote. Usa as notas de faturamento_acoes.js.
// Reexecutável. Sozinho (banco já gerado): DB_PREFIX=demo node demo/dados/pacote_xml.js
const u = require('./util');

const { T } = u;
const CORRECOES = ['Correcao do complemento do endereco de entrega: bloco B, sala 12.', 'Correcao da placa do veiculo do transporte: ABC1D23.'];
const evento = (chave, texto) => `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><evento versao="1.00"><infEvento Id="ID110110${chave}01"><cOrgao>41</cOrgao><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><tpEvento>110110</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Carta de Correcao</descEvento><xCorrecao>${texto}</xCorrecao></detEvento></infEvento></evento><retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${chave}</chNFe></infEvento></retEvento></procEventoNFe>`;

async function gerar(ctx = { contagem: {} }) {
  const notas = await u.sql(`SELECT x.CODIGO, TRIM(n.CHAVE_NFE) CHAVE FROM ${T('principal', 'xml_fatur')} x JOIN ${T('principal', 'cad_nf')} n ON n.CODIGO = x.FATUR
    JOIN ${T('principal', 'series')} s ON s.CODIGO = n.SERIE
    WHERE n.FILIAL = 1 AND s.MODELO = '55' AND s.ORIGEM = 'P' AND n.SITUACAO_NFE = 'A' AND n.CANCELADA <> 'S' AND CHAR_LENGTH(TRIM(n.CHAVE_NFE)) = 44
      AND IFNULL(x.XML_NFE, '') <> '' AND n.DATA_EMISSAO >= DATE_FORMAT(CURDATE(), '%Y-%m-01') ORDER BY n.CODIGO LIMIT ${CORRECOES.length}`);
  for (const [i, n] of notas.entries()) await u.sql(`UPDATE ${T('principal', 'xml_fatur')} SET XML_CARTA = ? WHERE CODIGO = ?`, [evento(n.CHAVE, CORRECOES[i]), n.CODIGO]);
  ctx.contagem['cartas de correção (pacote de XML)'] = notas.length;
}

module.exports = { gerar };

if (require.main === module) {
  const ctx = { contagem: {} };
  gerar(ctx).then(() => { console.log(ctx.contagem); return u.fechar(); }).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
