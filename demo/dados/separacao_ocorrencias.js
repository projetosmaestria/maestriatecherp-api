// Ocorrências da separação (Vendas > Relatórios gerenciais > Ocorrências da separação): sessões de separação
// por leitor e leituras recusadas dos últimos 60 dias, como a aplicação SAX Separação (Windows) grava em
// xlog.separacao_sessao e xlog.separacao_ocorrencia (script_separacao_ocorrencias.sql). A aplicação não existe no
// demo, então os registros são gravados direto por SQL. Cada colaborador tem um perfil de erro (de cuidadoso a
// desatento) e alguns produtos "difíceis" (embalagens parecidas, lote) concentram as ocorrências, para os rankings.
// Sozinho: node demo/dados/separacao_ocorrencias.js (apaga e grava de novo as duas tabelas do demo)
const u = require('./util');

// Operadores (cad_vend 2 a 8) com a chance de cada leitura ser recusada
const PERFIS = [
  { usuario: 2, erro: 0.03 }, { usuario: 3, erro: 0.12 }, { usuario: 4, erro: 0.05 }, { usuario: 5, erro: 0.08 },
  { usuario: 6, erro: 0.18 }, { usuario: 7, erro: 0.04 }, { usuario: 8, erro: 0.10 },
];
const ESTACOES = ['EXPEDICAO-01', 'EXPEDICAO-02', 'DEPOSITO-PC', 'BALCAO-03'];
// Tipos com o peso de cada um entre as ocorrências
const TIPOS = [
  ['FORA_DO_PEDIDO', 34], ['ACIMA_DO_VENDIDO', 26], ['NAO_ENCONTRADO', 20], ['LOTE_SERIE', 10], ['PRODUTO_INATIVO', 6], ['OUTRO', 4],
];
const sortearTipo = () => {
  let r = u.inteiro(1, TIPOS.reduce((s, t) => s + t[1], 0));
  for (const [tipo, peso] of TIPOS) { if ((r -= peso) <= 0) return tipo; }
  return 'OUTRO';
};
const ean = (produto) => `789${String(10000 + produto * 37).padStart(9, '0').slice(-9)}${produto % 10}`;
const hora = (d, h, m, s) => `${d} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('xlog', 'separacao_sessao'))) {
    if (ctx && ctx.avisos) ctx.avisos.push('Ocorrências da separação: rode scripts_banco/script_separacao_ocorrencias.sql no demo_xlog.');
    return 0;
  }
  await u.sql(`DELETE FROM ${T('xlog', 'separacao_ocorrencia')}`);
  await u.sql(`DELETE FROM ${T('xlog', 'separacao_sessao')}`);

  const pedidos = await u.sql(`SELECT o.CODIGO codigo, o.FILIAL filial FROM ${T('principal', 'cad_orca')} o
    WHERE EXISTS (SELECT 1 FROM ${T('principal', 'pro_orca')} p WHERE p.ORCAMENTO = o.CODIGO) ORDER BY o.CODIGO`);
  if (!pedidos.length) return 0;
  const itens = await u.sql(`SELECT ORCAMENTO orcamento, SEQUENCIA sequencia, PRODUTO produto, QUANTIDADE quantidade
    FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?) ORDER BY ORCAMENTO, SEQUENCIA`, [pedidos.map((p) => p.codigo)]);
  const produtos = (await u.sql(`SELECT CODIGO codigo, ATIVO ativo FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 80`));
  const operadores = await u.sql(`SELECT CODIGO codigo, APELIDO apelido FROM ${T('publico', 'cad_vend')} WHERE CODIGO IN (?)`, [PERFIS.map((p) => p.usuario)]);
  const apelido = Object.fromEntries(operadores.map((o) => [o.codigo, o.apelido || '']));
  const perfis = PERFIS.filter((p) => apelido[p.usuario] !== undefined);
  // Produtos "difíceis": parte das ocorrências cai sempre neles
  const dificeis = u.alguns(produtos.map((p) => p.codigo), 5, 5);

  let sessoes = 0;
  let ocorrencias = 0;
  for (let d = -59; d <= 0; d++) {
    const data = u.dia(d);
    const semana = new Date(data + 'T12:00:00').getDay();
    if (semana === 0) continue; // domingo sem expedição
    const qtdSessoes = semana === 6 ? u.inteiro(1, 3) : u.inteiro(3, 8);
    for (let s = 0; s < qtdSessoes; s++) {
      const perfil = u.escolher(perfis);
      const pedido = u.escolher(pedidos);
      const doPedido = itens.filter((i) => i.orcamento === pedido.codigo);
      const inicioH = u.inteiro(7, 17);
      const inicioM = u.inteiro(0, 59);
      const inicio = hora(data, inicioH, inicioM, u.inteiro(0, 59));
      const duracao = u.inteiro(4, 35);
      const fimTotal = inicioH * 60 + inicioM + duracao;
      const fim = hora(data, Math.min(Math.floor(fimTotal / 60), 23), fimTotal % 60, u.inteiro(0, 59));
      const leituras = u.inteiro(4, 36);
      let erros = 0;
      for (let l = 0; l < leituras; l++) if (u.chance(perfil.erro)) erros++;
      // A última sessão de hoje fica em andamento; algumas parciais e canceladas
      const emAndamento = d === 0 && s === qtdSessoes - 1;
      const resultado = emAndamento ? 'A' : u.chance(0.07) ? 'C' : u.chance(0.15) ? 'P' : 'I';
      const estacao = u.escolher(ESTACOES);
      const sessaoId = await u.inserir('xlog', 'separacao_sessao', [{
        ORCAMENTO: pedido.codigo, EMPRESA_ID: pedido.filial, USUARIO_ID: perfil.usuario, APELIDO: apelido[perfil.usuario].slice(0, 20),
        ESTACAO: estacao, ORIGEM: 'SAX_SEPARACAO', VERSAO_APP: '1.0.0', INICIO: inicio, FIM: emAndamento ? null : fim,
        RESULTADO: resultado, LEITURAS: leituras, OCORRENCIAS: erros,
      }]);
      sessoes++;
      const linhas = [];
      for (let e = 0; e < erros; e++) {
        const tipo = sortearTipo();
        const item = u.escolher(doPedido);
        const minuto = inicioM + Math.floor((duracao * (e + 1)) / (erros + 1));
        const dataHora = hora(data, Math.min(inicioH + Math.floor(minuto / 60), 23), minuto % 60, u.inteiro(0, 59));
        let produto = 0; let sequencia = 0; let qtdePedido = 0; let qtdeSeparada = 0; let fator = 1; let mensagem = ''; let lido = '';
        if (tipo === 'NAO_ENCONTRADO') {
          lido = u.chance(0.5) ? `789${u.inteiro(100000000, 999999999)}${u.inteiro(0, 9)}` : `${u.inteiro(1000, 99999)}`;
          mensagem = `Código ${lido} não encontrado no cadastro de produtos.`;
        } else if (tipo === 'FORA_DO_PEDIDO') {
          produto = u.chance(0.55) ? u.escolher(dificeis) : u.escolher(produtos).codigo;
          lido = ean(produto);
          mensagem = `O produto ${produto} não faz parte do pedido ${pedido.codigo}.`;
        } else if (tipo === 'ACIMA_DO_VENDIDO' || tipo === 'LOTE_SERIE') {
          const alvo = u.chance(0.45) && doPedido.some((i) => dificeis.includes(i.produto)) ? doPedido.find((i) => dificeis.includes(i.produto)) : item;
          produto = alvo.produto; sequencia = alvo.sequencia; qtdePedido = Number(alvo.quantidade) || 1;
          lido = ean(produto);
          if (tipo === 'ACIMA_DO_VENDIDO') {
            fator = u.chance(0.3) ? 12 : 1;
            qtdeSeparada = qtdePedido;
            mensagem = `Quantidade acima do vendido: pedido ${qtdePedido}, já separado ${qtdeSeparada}.`;
          } else {
            qtdeSeparada = Math.max(0, Math.floor(qtdePedido / 2));
            mensagem = `O produto ${produto} controla lote: informe o lote antes de ler.`;
          }
        } else if (tipo === 'PRODUTO_INATIVO') {
          const inativos = produtos.filter((p) => p.ativo === 'N');
          produto = (inativos.length && u.chance(0.6) ? u.escolher(inativos) : u.escolher(produtos)).codigo;
          lido = ean(produto);
          mensagem = `O produto ${produto} está inativo no cadastro.`;
        } else {
          produto = item.produto; sequencia = item.sequencia; qtdePedido = Number(item.quantidade) || 1;
          lido = ean(produto);
          mensagem = 'Leitura repetida em menos de 1 segundo (ignorada).';
        }
        linhas.push({
          SESSAO_ID: sessaoId, DATA_HORA: dataHora, ORCAMENTO: pedido.codigo, EMPRESA_ID: pedido.filial, USUARIO_ID: perfil.usuario,
          APELIDO: apelido[perfil.usuario].slice(0, 20), ESTACAO: estacao, TIPO: tipo, CODIGO_LIDO: lido, PRODUTO: produto,
          SEQUENCIA: sequencia, QTDE_PEDIDO: qtdePedido, QTDE_SEPARADA: qtdeSeparada, FATOR_QTDE: fator, MENSAGEM: mensagem.slice(0, 255),
        });
      }
      if (linhas.length) await u.inserir('xlog', 'separacao_ocorrencia', linhas);
      ocorrencias += linhas.length;
    }
  }
  // Permissão 1017: Carla consulta e exporta; Rafael só consulta (o Exportar mostra o aviso). Demais sem acesso.
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR IN (2, 3) AND OPCOES IN ('1017.01', '1017.02')`);
  await u.inserir('principal', 'permissoes', [
    { VENDEDOR: 2, OPCOES: '1017.01' }, { VENDEDOR: 2, OPCOES: '1017.02' }, { VENDEDOR: 3, OPCOES: '1017.01' },
  ]);
  if (ctx && ctx.contagem) ctx.contagem['Ocorrências da separação'] = ocorrencias;
  return { sessoes, ocorrencias };
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then((r) => console.log(`Ocorrências da separação: ${r.sessoes} sessão(ões), ${r.ocorrencias} ocorrência(s)`)).then(() => u.fechar())
    .catch((e) => { console.error(e); process.exit(1); });
}
