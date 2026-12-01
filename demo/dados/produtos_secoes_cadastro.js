// Produtos: seções do cadastro que vieram do menu de contexto do desktop — local por setor com histórico de trocas,
// estoque mínimo por setor, códigos extras, comissão de montagem e classificação do produto. Tudo pela API (o histórico
// de locais e o log do produto ficam reais), no cimento (produto 1) e na argamassa (produto 3). Fictício e reexecutável.
const u = require('./util');

async function gerar() {
  const T = u.T;
  const produtos = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} WHERE CODIGO IN (1, 3) ORDER BY CODIGO`);
  if (!produtos.length) return;
  const setores = await u.sql(`SELECT CODIGO, FILIAL FROM ${T('principal', 'setores')} WHERE ATIVO = 'S' ORDER BY CODIGO`);
  const setor = (codigo) => setores.find((s) => Number(s.CODIGO) === codigo);
  const cimento = 1;

  // Locais: o cimento mudou de prateleira duas vezes no Depósito e ganhou local na Loja e no Depósito externo
  if (setor(2)) {
    await u.api('PUT', `/produto/${cimento}/setores`, { setores: [{ setor: 2, local: 'Rua 7 - prateleira 12' }] }, { tolerar: true });
    await u.api('PUT', `/produto/${cimento}/setores`, { setores: [{ setor: 2, local: 'Rua 7 - prateleira 14' }] }, { tolerar: true });
    await u.api('PUT', `/produto/${cimento}/setores`, { setores: [{ setor: 2, local: 'Rua 3 - palete 2', estoque_minimo: 80 }] }, { tolerar: true });
  }
  const outros = [];
  if (setor(1)) outros.push({ setor: 1, local: 'Gôndola 4, lado B', estoque_minimo: 20 });
  if (setor(6)) outros.push({ setor: 6, local: 'Galpão B, baia 4', estoque_minimo: 0 });
  if (outros.length) await u.api('PUT', `/produto/${cimento}/setores`, { setores: outros }, { tolerar: true });

  // Códigos extras (código do fornecedor e código de barras do fardo)
  await u.api('PUT', `/produto/${cimento}/codigos_extras`, {
    codigos: [
      { codigo_extra: 'CPII-E32-50', codigo_barras: '7890000000017' },
      { codigo_extra: 'FARDO-10', codigo_barras: '17890000000014' },
      { codigo_extra: 'VOT-50KG', codigo_barras: '' },
    ],
  }, { tolerar: true });

  // Comissão de montagem: Produção da empresa 1 e a loja da empresa 2
  const comissoes = [];
  if (setor(4)) comissoes.push({ filial: Number(setor(4).FILIAL), setor: 4, valor: 2.5 });
  if (setor(7)) comissoes.push({ filial: Number(setor(7).FILIAL), setor: 7, valor: 1.75 });
  if (comissoes.length) await u.api('PUT', `/produto/${cimento}/comissao_montagem`, { comissoes }, { tolerar: true });

  // Classificação: 02 Materiais básicos > 02.01 Cimentos e argamassas (a tela de classificações grava em maiúsculas)
  if (await u.existeTabela('publico', 'classificacao_produto')) {
    const garantir = async (codigo, nome) => {
      const [c] = await u.sql(`SELECT ID FROM ${T('publico', 'classificacao_produto')} WHERE COD_CLASSIFICACAO = ?`, [codigo]);
      if (c) return Number(c.ID);
      const r = await u.api('POST', '/classificacao_produto', { codigo, nome }, { tolerar: true });
      const [n] = await u.sql(`SELECT ID FROM ${T('publico', 'classificacao_produto')} WHERE COD_CLASSIFICACAO = ?`, [codigo]);
      return n ? Number(n.ID) : u.idDe(r, 'id');
    };
    await garantir('02', 'MATERIAIS BÁSICOS');
    const cimentos = await garantir('02.01', 'CIMENTOS E ARGAMASSAS');
    if (cimentos) {
      for (const p of produtos) await u.api('PUT', `/produto/${p.CODIGO}/classificacao`, { classificacao_id: cimentos }, { tolerar: true });
    }
  }
}

module.exports = { gerar };
