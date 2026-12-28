// Tagliari > Planilhas de emplacamento no demo — proprietários, chassis, placas e telefones fictícios.
// Cria a tabela (só a Tagliari tem) e a permissão pelo script_planilha_emplacamento.sql, importa três meses pela API (como a
// tela faz) e acompanha parte deles pela API, para o histórico.
// Sozinho: node demo/dados/planilhas_emplacamento.js [--limpar]
const fs = require('fs');
const path = require('path');
const u = require('./util');

const T = (t) => u.T('principal', t);
const CABECALHO = ['Codigo Municipio', 'Mês', 'Região', 'UF', 'Municipio', 'Fabricante', 'Produto', 'família', 'Tipo Veículo', 'Chassi', 'Placa', 'Quantidade', 'Distribuidor', 'Modelo',
  'Documento', 'PJ/PF', 'Proprietário', 'Atividade', 'Endereço', 'Bairro', 'Cidade', 'Estado', 'CEP', 'TEL-1', 'TEL-2', 'TEL-3', 'E-MAIL-1', 'E-MAIL-2'];
const CIDADES = [[4115200, 'MARINGA', 'Maringá', '87020'], [4113700, 'LONDRINA', 'Londrina', '86010'], [4126256, 'SARANDI', 'Sarandi', '87111'], [4105508, 'CIANORTE', 'Cianorte', '87200'],
  [4118402, 'PARANAVAI', 'Paranavaí', '87701'], [4128104, 'UMUARAMA', 'Umuarama', '87501'], [4104303, 'CAMPO MOURAO', 'Campo Mourão', '87300'], [4101507, 'ARAPONGAS', 'Arapongas', '86700']];
const PRODUTOS = [['Basculante', 'Semirreboque', 'SR Basculante 3E'], ['Graneleiro', 'Semirreboque', 'SR Graneleiro 3E'], ['Sider', 'Semirreboque', 'SR Sider 3E'], ['Carga seca', 'Carroceria', 'Carroceria Carga Seca 7m'], ['Baú frigorífico', 'Carroceria', 'Baú Frigorífico 8m']];
const FABRICANTES = ['Fabricante Exemplo A', 'Fabricante Exemplo B', 'Implementos Modelo'];
const NOMES = ['Transportes Aurora do Vale Ltda', 'Agropecuária Serra Clara Ltda', 'Rodoviário Pinhal Verde Ltda', 'Construtora Ponte Nova Ltda', 'Cooperativa Campos Gerais Exemplo', 'Logística Rio Manso Ltda',
  'Distribuidora Boa Safra Ltda', 'Frigorífico Colina Azul Ltda', 'Mineração Pedra Branca Exemplo Ltda', 'Cerealista Três Lagoas Ltda'];
const RUAS = ['Rua das Palmeiras', 'Avenida dos Ipês', 'Rua Projetada A', 'Rodovia do Exemplo, km 12'];

const mes = (atras) => { const d = new Date(`${u.dia(0).slice(0, 7)}-15T12:00:00`); d.setMonth(d.getMonth() - atras); return d.toLocaleDateString('sv-SE').slice(0, 7); };
const chassi = (atras, i) => `9ZZDEMO${String(3 - atras)}${String(i).padStart(9, '0')}`;

function linha(atras, i) {
  const [ibge, municipio, cidade, cep] = CIDADES[(i * 3 + atras) % CIDADES.length];
  const [produto, familia, modelo] = PRODUTOS[(i + atras) % PRODUTOS.length];
  const nome = NOMES[(i * 7 + atras) % NOMES.length];
  const [a, m] = mes(atras).split('-');
  return [ibge, `${m}/${a}`, 'SUL', 'PR', municipio, FABRICANTES[i % 3], produto, familia, familia === 'Carroceria' ? 'Caminhão' : 'Reboque', chassi(atras, i), `DEM${i % 10}A${String(10 + ((i * 7 + atras) % 90))}`, 1,
    `Distribuidor Exemplo ${1 + (i % 4)}`, modelo, u.cnpj(), 'PJ', nome, 'Transporte rodoviário de carga', `${RUAS[i % RUAS.length]}, ${100 + i * 13}`, 'Centro', cidade, 'PR', `${cep}-${String(100 + i).padStart(3, '0')}`,
    u.fixo(), u.celular(), '', i % 4 ? u.emailDe(nome) : '', ''];
}

/** Roda o script do banco (o demo é recriado sem esta tabela). */
async function prepararBanco() {
  const texto = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts_banco', 'script_planilha_emplacamento.sql'), 'utf8')
    .replace(/\$\{DB_PREFIX\}/g, u.PREFIXO).replace(/^--.*$/gm, '');
  for (const comando of texto.split(/;\s*$/m).map((c) => c.trim()).filter(Boolean)) {
    // "PREPARE ...; EXECUTE ...; DEALLOCATE ..." vêm na mesma linha
    for (const parte of comando.startsWith('PREPARE') ? comando.split(';') : [comando]) if (parte.trim()) await u.sql(parte.trim());
  }
}

async function limpar() {
  await prepararBanco();
  await u.sql(`DELETE FROM ${T('tagliari_planilha')} WHERE chassi LIKE '9ZZDEMO%'`);
  await u.sql(`DELETE FROM ${u.T('xlog', 'log_alteracao')} WHERE TABELA LIKE 'tagliari_planilha%'`);
}

async function gerar(ctx) {
  await limpar();
  // O vendedor vê os emplacamentos das suas sub-regiões: 6 (Sarandi) do 2 e 15 (Arapongas) do 3
  for (const [subregiao, vendedor] of [[6, 2], [15, 3]]) await u.sql(`UPDATE ${u.T('publico', 'subregioes')} SET VENDEDOR_ID = ? WHERE CODIGO = ? AND COALESCE(VENDEDOR_ID, 0) = 0`, [vendedor, subregiao]);
  let total = 0;
  for (const atras of [2, 1, 0]) {
    const linhas = Array.from({ length: 24 }, (_, i) => linha(atras, i + 1));
    const r = await u.api('POST', '/tagliari_planilha/importacao', { arquivo: `emplacamentos-${mes(atras)}.xlsx`, cabecalho: CABECALHO, linhas });
    total += r.gravados;
  }
  const lote = (atras, ...n) => n.map((i) => chassi(atras, i));
  await u.api('PUT', '/tagliari_planilha/lote', { chassis: lote(2, 1, 4, 9, 13, 18), situacao: 1 });
  await u.api('PUT', '/tagliari_planilha/lote', { chassis: lote(2, 2, 7, 11), situacao: 2, motivo: 'Preço' });
  await u.api('PUT', '/tagliari_planilha/lote', { chassis: lote(1, 3, 8), situacao: 2, motivo: 'Condição de pagamento' });
  await u.api('PUT', `/tagliari_planilha/${chassi(1, 5)}`, { situacao: 1, observacoes: 'Fechou com a proposta de três unidades.', subregiao: 13 });
  await u.api('PUT', `/tagliari_planilha/${chassi(0, 1)}`, { observacoes: 'Primeiro contato feito, retornar na próxima semana.' });
  if (ctx && ctx.contagem) ctx.contagem['Planilhas de emplacamento'] = total;
  return total;
}

module.exports = { gerar, limpar, linha, CABECALHO };

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    if (process.argv.includes('--limpar')) { await limpar(); console.log('Emplacamentos do demo apagados.'); } else console.log(`${await gerar()} emplacamentos fictícios.`);
    await u.fechar();
  })().catch(async (e) => { console.error(e.message); await u.fechar(); process.exit(1); });
}
