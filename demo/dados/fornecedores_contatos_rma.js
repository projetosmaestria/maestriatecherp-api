// Fornecedores: contatos (pela API, para o histórico ter alterações reais), movimentos de saldo/R.M.A. e um cliente
// com o mesmo CNPJ de um fornecedor (gravado sem máscara) para a cópia de fornecedores para clientes mostrar a ligação.
// Tudo fictício, para os testes e os prints da wiki.
const u = require('./util');

const CONTATOS = [
  [{ nome: 'Mariana Souza', setor: 'Comercial', telefone: '(44) 3016-9111', ramal: '21', celular: '(44) 99820-1122', email: 'mariana.souza@exemplo.com.br' },
    { nome: 'Paulo Lima', setor: 'Financeiro', telefone: '(44) 3016-9112', email: 'financeiro@exemplo.com.br', observacoes: 'Boletos e notas fiscais por e-mail.' },
    { nome: 'Renata Alves', setor: 'Qualidade', celular: '(44) 99812-3344', email: 'qualidade@exemplo.com.br', observacoes: 'Responsável pelas análises de R.M.A.' }],
  [{ nome: 'Carlos Menezes', setor: 'Vendas', telefone: '(11) 3902-9575', celular: '(11) 98123-4567', email: 'carlos.menezes@exemplo.com.br' },
    { nome: 'Júlia Ramos', setor: 'Logística', telefone: '(11) 3902-9576', ramal: '104', email: 'logistica@exemplo.com.br' }],
  [{ nome: 'Fernanda Costa', setor: 'Atendimento', celular: '(47) 99654-3210', email: 'atendimento@exemplo.com.br' }],
];

async function gerar() {
  const T = u.T;
  const fornecedores = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 3`)).map((f) => f.CODIGO);
  if (!fornecedores.length) return;

  // Contatos pela API: primeiro uma versão e depois a final, para o histórico mostrar a alteração
  await u.prepararApi();
  for (const [i, codigo] of fornecedores.entries()) {
    const lista = CONTATOS[i] || [];
    await u.api('PUT', `/fornecedor/${codigo}`, { contatos: lista.slice(0, 1) }, { tolerar: true });
    await u.api('PUT', `/fornecedor/${codigo}`, { contatos: lista }, { tolerar: true });
  }

  // Movimentos de saldo/R.M.A.: produtos enviados ao fornecedor para análise e o que já voltou
  // (os movimentos de saldo dos fornecedores do demo são só os desta etapa)
  await u.sql(`DELETE FROM ${T('principal', 'mvto_saldos')} WHERE CLI_FOR = 'F' AND COD_CLI_FOR IN (${fornecedores.map(Number).join(',')})`);
  const produtos = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 4`)).map((p) => p.CODIGO);
  const saldos = [];
  for (const [i, codigo] of fornecedores.slice(0, 2).entries()) {
    let item = 0;
    produtos.slice(i, i + 3).forEach((produto, k) => {
      const qtd = 4 + ((i + k) % 3) * 2;
      saldos.push({ COD_CLI_FOR: codigo, CLI_FOR: 'F', ITEM: ++item, CHAVE_MVTO: 0, PRODUTO: produto, ENT_SAI: 'S', QUANTIDADE: qtd, VALOR_UNITARIO: 28 + k * 9.5,
        CUSTO_MEDIO: 24 + k * 8, UNIDADE: 'UN', FATOR_VAL: 1, FATOR_QTDE: 1, DATA_MVTO: u.dia(-(50 - k * 6)), HORA_MVTO: '09:20:00', RESPONSAVEL: 1,
        HISTORICO: 'R.M.A. - enviado ao fornecedor para análise' });
      if (k !== 1) {
        saldos.push({ COD_CLI_FOR: codigo, CLI_FOR: 'F', ITEM: ++item, CHAVE_MVTO: 0, PRODUTO: produto, ENT_SAI: 'E', QUANTIDADE: k ? qtd : qtd / 2, VALOR_UNITARIO: 28 + k * 9.5,
          CUSTO_MEDIO: 24 + k * 8, UNIDADE: 'UN', FATOR_VAL: 1, FATOR_QTDE: 1, DATA_MVTO: u.dia(-(20 - k * 4)), HORA_MVTO: '16:10:00', RESPONSAVEL: 1,
          HISTORICO: 'R.M.A. - devolvido pelo fornecedor após análise' });
      }
    });
  }
  await u.inserir('principal', 'mvto_saldos', saldos);

  // Cliente com o CNPJ de um fornecedor sem cliente ligado (gravado sem máscara): a cópia liga os dois em vez de duplicar
  const [livre] = await u.sql(`SELECT f.CODIGO, f.RAZAO_SOCIAL, f.NOME_FANTASIA, f.CNPJ FROM ${T('publico', 'cad_forn')} f
    WHERE f.ATIVO = 'S' AND f.FIS_JUR = 'J' AND COALESCE(f.CLIENTE_COPIA_ID, 0) = 0 AND f.CODIGO > 3
      AND NOT EXISTS (SELECT 1 FROM ${T('publico', 'cad_clie')} c WHERE c.FORNECEDOR_COPIA_ID = f.CODIGO
        OR REPLACE(REPLACE(REPLACE(c.CPF, '.', ''), '/', ''), '-', '') = REPLACE(REPLACE(REPLACE(f.CNPJ, '.', ''), '/', ''), '-', ''))
    ORDER BY f.CODIGO DESC LIMIT 1`);
  if (livre) {
    await u.inserir('publico', 'cad_clie', [{ NOME: livre.RAZAO_SOCIAL, APELIDO: `${livre.NOME_FANTASIA} (cliente)`, CPF: String(livre.CNPJ).replace(/\D/g, ''), FIS_JUR: 'J', ATIVO: 'S',
      DATA_CADASTRO: u.dia(-90), OBSERVACOES: '', OBS_BANCARIA: '', OBS_COMERCIAL1: '', OBS_COMERCIAL2: '', OBS_COMERCIAL3: '', OBS_PESSOAL: '' }]);
  }
}

module.exports = { gerar };
