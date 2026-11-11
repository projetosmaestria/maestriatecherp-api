// Etiquetas (fase 1): pedidos com volumes, peso, transportadora e informação de entrega; um pedido sem volumes (a tela
// pede a quantidade); caixas da separação (uma já faturada); notas autorizadas com volumes, espécie, peso,
// transportadora e código de rastreamento (uma sem volumes); um modelo do cliente copiado do pronto dos Correios (pela
// API) e um histórico de emissões fictício. Carla Menezes e Rafael Tavares recebem só 322.01 (Etiquetas – Pedidos): sem
// 112.01 nem 033.11, a geração de faturamento mostra o "Acesso negado"; Rafael só vê a empresa 1. Tudo fictício. Reexecutável.
// Precisa do scripts_banco/script_etiquetas.sql aplicado nos bancos demo_* (criar_bancos.sh copia a estrutura da engepad).
// Sozinho: node demo/dados/etiquetas.js
const u = require('./util');

const PEDIDOS_COM_VOLUME = [
  { codigo: 43, volumes: 3, peso: 48.5, info: 'Entregar no portão lateral, das 8h às 17h' },
  { codigo: 51, volumes: 2, peso: 22.3, info: 'Ligar antes de entregar' },
  { codigo: 66, volumes: 1, peso: 6.8, info: '' },
];
const PEDIDO_SEM_VOLUME = 68;
const CAIXAS = [
  { pedido: 43, peso: 16.2, qtde: 12, faturada: 'S' },
  { pedido: 43, peso: 18.1, qtde: 9, faturada: 'N' },
  { pedido: 43, peso: 14.2, qtde: 6, faturada: 'N' },
  { pedido: 51, peso: 11.5, qtde: 4, faturada: 'N' },
  { pedido: 51, peso: 10.8, qtde: 3, faturada: 'N' },
];
const NOTAS = [
  { nf: 2111, volumes: 2, peso: 32.4, pedido: 43, rastreio: 'AB123456785BR' },
  { nf: 2112, volumes: 1, peso: 7.9, pedido: 51, rastreio: '' },
  { nf: 2113, volumes: 3, peso: 41.0, pedido: 66, rastreio: 'AC987654321BR' },
];
const NOTA_SEM_VOLUME = 2114;
const MARCA_EMISSAO = 'demo0000000000'; // GERACAO das emissões fictícias (14 + 2 dígitos)

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('publico', 'etiqueta_modelo'))) {
    const aviso = 'etiquetas: tabelas ausentes — aplique scripts_banco/script_etiquetas.sql nos bancos demo_*';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  const [transp] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL LIKE 'Transportes%' ORDER BY CODIGO LIMIT 1`);
  const transportadora = transp ? transp.CODIGO : 0;

  for (const p of PEDIDOS_COM_VOLUME) {
    await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET QUANTIDADE = ?, PESO_BRUTO = ?, PESO_LIQUIDO = ?, TRANSPORTADORA = ?, INFO_ENTREGA = ?, PREVISAO_ENTREGA = ? WHERE CODIGO = ?`,
      [p.volumes, p.peso, Math.round(p.peso * 0.95 * 100) / 100, transportadora, p.info, u.dia(3), p.codigo]);
  }
  await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET QUANTIDADE = 0 WHERE CODIGO = ?`, [PEDIDO_SEM_VOLUME]);

  // Caixas da separação (refeitas a cada execução para os pedidos acima)
  const pedidosCaixa = [...new Set(CAIXAS.map((c) => c.pedido))];
  await u.sql(`DELETE FROM ${T('principal', 'caixa_separacao')} WHERE ORCAMENTO IN (?)`, [pedidosCaixa]);
  const contador = {};
  await u.inserir('principal', 'caixa_separacao', CAIXAS.map((c) => {
    contador[c.pedido] = (contador[c.pedido] || 0) + 1;
    return { ORCAMENTO: c.pedido, CODIGO_BARRAS_CAIXA: `${String(c.pedido).padStart(6, '0')}${String(contador[c.pedido]).padStart(3, '0')}`, PESO: c.peso, QTDE_SEPARADA: c.qtde, FATURADA: c.faturada };
  }));

  // Notas autorizadas (as NF-e de demo/dados/faturamento_acoes.js) com volumes, transporte e rastreio
  for (const n of NOTAS) {
    const [nota] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE FILIAL = 1 AND NUMERO_NF = ? AND CHAVE_NFE <> '' LIMIT 1`, [n.nf]);
    if (!nota) continue;
    await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET QUANTIDADE = ?, ESPECIE = 'Caixa', MARCA = 'Exemplo', NUMERO = ?, PESO_BRUTO = ?, PESO_LIQUIDO = ?, TRANSPORTADORA = ?, FRETE = 'C', PEDIDO = ? WHERE CODIGO = ?`,
      [n.volumes, `1 a ${n.volumes}`, n.peso, Math.round(n.peso * 0.94 * 100) / 100, transportadora, n.pedido, nota.CODIGO]);
    await u.sql(`DELETE FROM ${T('principal', 'codigo_rastreamento')} WHERE COD_NF = ?`, [nota.CODIGO]);
    if (n.rastreio) {
      await u.sql(`INSERT INTO ${T('principal', 'codigo_rastreamento')} (COD_ORCAMENTO, COD_NF, COD_RASTREIO, DATA_CADASTRO, OBSERVACOES) VALUES (?, ?, ?, NOW(), '')`, [n.pedido, nota.CODIGO, n.rastreio]);
    }
  }
  await u.sql(`UPDATE ${T('principal', 'cad_nf')} SET QUANTIDADE = 0 WHERE FILIAL = 1 AND NUMERO_NF = ? AND CHAVE_NFE <> ''`, [NOTA_SEM_VOLUME]);

  // Carla e Rafael: só Etiquetas – Pedidos (prints do bloqueio no faturamento; Rafael só vê a empresa 1, e o pedido 76
  // da empresa 2 responde "não encontrado")
  for (const vendedor of [2, 3]) {
    await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT ?, '322.01' FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = ? AND OPCOES = '322.01')`, [vendedor, vendedor]);
  }

  // Modelo do cliente: cópia do pronto dos Correios (pela API, com histórico de inclusão). Sem a API nova no ar, só avisa.
  let copia = null;
  const [correios] = await u.sql(`SELECT ID FROM ${T('publico', 'etiqueta_modelo')} WHERE CHAVE_SISTEMA = 'CORREIOS_PEDIDO'`);
  const nomeCopia = 'Correios – pedido com aviso de frágil (Exemplo)';
  const [existe] = await u.sql(`SELECT ID FROM ${T('publico', 'etiqueta_modelo')} WHERE NOME = ?`, [nomeCopia]);
  if (existe) copia = existe.ID;
  else if (correios) {
    try {
      const r = await u.api('POST', `/etiquetas/modelos/${correios.ID}/copiar`, { nome: nomeCopia }, { tolerar: true });
      copia = r ? r.id : null;
    } catch (e) {
      u.falhas.push(`etiquetas: modelo do exemplo não copiado (${e.message})`); // API demo fora do ar ou sem prepararApi
    }
  }

  // Histórico de emissões fictício (refeito a cada execução)
  await u.sql(`DELETE FROM ${T('xlog', 'etiqueta_emissao')} WHERE GERACAO LIKE ?`, [`${MARCA_EMISSAO}%`]);
  const [danfe] = await u.sql(`SELECT ID, NOME FROM ${T('publico', 'etiqueta_modelo')} WHERE CHAVE_SISTEMA = 'DANFE_SIMPLIFICADO_ETIQUETA'`);
  const [nota2112] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_nf')} WHERE FILIAL = 1 AND NUMERO_NF = 2112 AND CHAVE_NFE <> '' LIMIT 1`);
  const emissoes = [];
  if (correios) emissoes.push({ GERACAO: `${MARCA_EMISSAO}01`, DATA_HORA: `${u.dia(-1)} 09:12:00`, USUARIO_ID: 2, APELIDO: 'Carla Menezes', IP: '127.0.0.1', MODELO_ID: correios.ID, MODELO_NOME: 'Correios 106,36 × 138,11 - pedido (por volume)', ORIGEM: 'PEDIDO', REGISTRO_ID: 51, FILIAL: 1, QTD_ETIQUETAS: 2, FORMATO: 'PDF', POSICAO_INICIAL: 1, DETALHE: '' });
  if (danfe && nota2112) emissoes.push({ GERACAO: `${MARCA_EMISSAO}02`, DATA_HORA: `${u.dia(-1)} 10:40:00`, USUARIO_ID: 1, APELIDO: 'Demonstração', IP: '127.0.0.1', MODELO_ID: danfe.ID, MODELO_NOME: danfe.NOME, ORIGEM: 'FATURAMENTO', REGISTRO_ID: nota2112.CODIGO, FILIAL: 1, QTD_ETIQUETAS: 1, FORMATO: 'PDF', POSICAO_INICIAL: 1, DETALHE: '' });
  if (emissoes.length) await u.inserir('xlog', 'etiqueta_emissao', emissoes);

  const total = PEDIDOS_COM_VOLUME.length + CAIXAS.length + NOTAS.length + (copia ? 1 : 0);
  if (ctx && ctx.contagem) ctx.contagem['Etiquetas (dados)'] = total;
  return total;
}

module.exports = { gerar, PEDIDOS_COM_VOLUME, PEDIDO_SEM_VOLUME, NOTAS, NOTA_SEM_VOLUME, CAIXAS };

if (require.main === module) {
  (async () => { await u.prepararApi(); return gerar(); })()
    .then((qtd) => console.log(`Etiquetas: ${qtd} registro(s) preparados${u.falhas.length ? `\n  ! ${u.falhas.join('\n  ! ')}` : ''}`))
    .then(() => u.fechar())
    .catch((e) => { console.error(e); process.exit(1); });
}
