const { createHash } = require('crypto');
const comercio = require('../../services/implantacao/seed/comercio');

/* Implantação de cliente novo: o seed do pacote Comércio (services/implantacao/seed/comercio.js), com um gravador de mentira. */

const dados = () => ({
	prefixo: 'clientenovo',
	empresa: {
		cnpj: '30507085000160', razao_social: 'Exemplo Ltda', nome_fantasia: 'Exemplo', inscricao_estadual: '123456', regime_tributario: 'S', cnae: '4744-0/99', telefone: '(44) 3000-1500', email: 'a@b.com', site: '',
		endereco: { cep: '87000-000', logradouro: 'Rua A', numero: '10', complemento: '', bairro: 'Centro', cidade: 'Maringá', uf: 'PR', codigo_ibge: '4115200' },
	},
	supervisor: { nome: 'Maria Souza', email: 'maria@exemplo.com.br', apelido: '', senha: 'Senha2026' },
});

function gravadorFalso() {
	let proximo = 100;
	const gravacoes = [];
	const atualizacoes = [];
	return {
		gravacoes,
		atualizacoes,
		inserir: jest.fn(async (tabela, linhas) => { gravacoes.push({ tabela, linhas }); proximo += 1; return proximo; }),
		colunas: jest.fn(async () => new Set(['TOKEN', 'CATEGORIA_GET', 'CATEGORIA_POST', 'PEDIDO_DELETE', 'ATIVO', 'PRODUTO_FILA'])),
		atualizar: jest.fn(async (tabela, campos, onde, params) => { atualizacoes.push({ tabela, campos, onde, params }); }),
	};
}

async function rodar(d = dados()) {
	const g = gravadorFalso();
	const ctx = {};
	for (const etapa of comercio.etapas) await etapa.executar({ g, dados: d, ctx });
	const linhas = (tabela) => g.gravacoes.filter((x) => x.tabela === tabela).flatMap((x) => x.linhas);
	return { g, ctx, linhas };
}

describe('Implantação: seed do pacote Comércio', () => {
	test('grava a empresa na filial 1 com o CNPJ formatado, o regime e o cliente sem exigir endereço', async () => {
		const { linhas } = await rodar();
		const [e] = linhas('empresas');
		expect(e).toMatchObject({ FILIAL: 1, RAZAO_SOCIAL: 'Exemplo Ltda', CNPJ: '30.507.085/0001-60', REGIME_TRIBUT: 'S', ESTADO: 'PR', CIDADE: 'Maringá', CONTRIB: 'S', ENDERECO_CLIENTE_OBRIGATORIO: 'N' });
	});

	test('empresa sem inscrição estadual é não contribuinte', async () => {
		const d = dados();
		d.empresa.inscricao_estadual = '';
		const { linhas } = await rodar(d);
		expect(linhas('empresas')[0].CONTRIB).toBe('N');
	});

	test('supervisor: senha só em SHA-256, troca no primeiro acesso, login pelo e-mail e filial 1', async () => {
		const { linhas, ctx } = await rodar();
		const [s] = linhas('cad_vend');
		expect(s.SENHA).toBe(createHash('sha256').update('Senha2026').digest('hex'));
		expect(JSON.stringify(linhas('cad_vend'))).not.toContain('Senha2026');
		expect(s).toMatchObject({ SUPERVISOR: 'S', ACESSO: 'S', ATIVO: 'S', BLOQUEADO: 'N', TROCAR_SENHA: 'S', APELIDO: 'MARIA', NOME: 'Maria Souza' });
		expect(linhas('usuario_filial')[0]).toMatchObject({ LIG_ID_USUARIO: ctx.supervisor, LIG_ID_FILIAL: 1 });
	});

	test('apelido informado vale no lugar do e-mail', async () => {
		const d = dados();
		d.supervisor.apelido = 'MARIA.S';
		expect((await rodar(d)).linhas('cad_vend')[0].APELIDO).toBe('MARIA.S');
	});

	test('setor Estoque é o padrão de venda e de compra; séries do molde com a numeração zerada', async () => {
		const { linhas } = await rodar();
		expect(linhas('setores')[0]).toMatchObject({ NOME: 'Estoque', PADRAO_VENDA: 'X', PADRAO_COMPRA: 'X', FILIAL: 1 });
		const series = linhas('series');
		expect(series.map((x) => x.NOME)).toEqual(['PS', 'PE', 'NE', 'XL', 'TR', 'CE']);
		expect(series.map((x) => x.MODELO)).toEqual(['01', '01', '55', '55', '57', '65']);
		series.forEach((x) => { expect(x.FILIAL).toBe(1); expect(x.ULT_NF).toBe(0); });
		expect(series.find((x) => x.NOME === 'NE').PRIM_NF).toBe(1);
	});

	test('transações padrão: compra, venda e devoluções, ligadas ao centro Comercial e ao setor, sem dados da empresa do molde', async () => {
		const { linhas, ctx } = await rodar();
		const t = linhas('transacoes');
		expect(t.map((x) => x.NOME)).toEqual(['COMPRA DE MERCADORIA', 'VENDA DE MERCADORIA', 'DEVOLUÇÃO DE COMPRA', 'DEVOLUÇÃO DE VENDA']);
		expect(t.map((x) => [x.TIPO, x.ENT_SAI])).toEqual([['C', 'E'], ['V', 'S'], ['D', 'S'], ['D', 'E']]);
		expect(t.map((x) => x.CFOP01)).toEqual([2, 250, 277, 19]);
		t.forEach((x) => {
			expect(x.FILIAL).toBe(1);
			expect(x.CENTRO_CUSTO).toBe(ctx.centroComercial);
			expect(x).not.toHaveProperty('ID');
			expect(Number(x.CFOP03)).toBeLessThan(1000);
		});
		expect(t[1].SETOR).toBe(ctx.setor);
		// as séries das transações são códigos das séries gravadas
		const codigos = new Set(linhas('series').map((x) => x.CODIGO));
		t.forEach((x) => [x.SERIE1, x.SERIE2, x.SERIE3].filter(Boolean).forEach((c) => expect(codigos.has(c)).toBe(true)));
	});

	test('unidades, tabela de preço padrão, formas de pagamento e a conta Caixa', async () => {
		const { linhas } = await rodar();
		expect(linhas('cad_unid').map((u) => u.SIGLA)).toEqual(['UN', 'PC', 'CX', 'KG', 'G', 'M', 'M2', 'M3', 'L', 'KIT']);
		expect(linhas('tab_precos')[0]).toMatchObject({ DESCRICAO: 'Varejo', PADRAO: 'S' });
		expect(linhas('cad_fpgt').map((f) => f.DESCRICAO)).toEqual(['À vista', '30 dias', '30/60 dias', '30/60/90 dias']);
		expect(linhas('cad_fpgt')[2].PRAZO_MEDIO).toBe(45);
		expect(linhas('ct_mvto')[0]).toMatchObject({ NOME: 'Caixa', FILIAL: 1 });
	});

	test('só o tipo Dinheiro cai na conta Caixa e todo tipo vale em toda forma de pagamento', async () => {
		const { linhas, ctx } = await rodar();
		const tipos = linhas('tip_rece');
		expect(tipos.map((t) => t.NOME)).toEqual(['Dinheiro', 'PIX', 'Boleto', 'Cartão de crédito', 'Cartão de débito', 'Transferência']);
		expect(tipos[0].CONTA).toBe(ctx.conta);
		tipos.slice(1).forEach((t) => expect(t.CONTA).toBe(0));
		expect(linhas('tiporec_fpgto')).toHaveLength(4 * 6);
	});

	test('plano financeiro: hierarquia com o superior apontando para o código do pai', async () => {
		const { g } = await rodar();
		const chamadas = g.inserir.mock.calls.filter(([t]) => t === 'plano_financeiro').map(([, l]) => l[0]);
		expect(chamadas).toHaveLength(comercio.PLANO.length);
		const raiz = chamadas.find((c) => c.COD_CONTABIL === '01');
		const filho = chamadas.find((c) => c.COD_CONTABIL === '01.01');
		const neto = chamadas.find((c) => c.COD_CONTABIL === '01.01.001');
		expect(raiz.SUPERIOR).toBe(0);
		expect(filho.SUPERIOR).toBeGreaterThan(0);
		expect(neto.SUPERIOR).toBeGreaterThan(filho.SUPERIOR);
		expect(neto).toMatchObject({ TIPO: 'O', RECEITA_DESPESA: 'R' });
		expect(chamadas.find((c) => c.COD_CONTABIL === '02').RECEITA_DESPESA).toBe('D');
	});

	test('situações, tipos de pedido, cliente padrão e vínculos da empresa', async () => {
		const { g, linhas, ctx } = await rodar();
		expect(linhas('cad_status').map((s) => s.DESCRICAO)).toEqual(['Em aberto', 'Aprovado', 'Faturado', 'Cancelado']);
		expect(linhas('tipos_pedidos').map((t) => t.TIPO)).toEqual(['Venda', 'Compra']);
		expect(linhas('cad_clie')[0]).toMatchObject({ NOME: 'Consumidor final', FIS_JUR: 'F', CONTRIB: 'N' });
		const v = g.atualizacoes.find((a) => a.tabela === 'empresas');
		expect(v.campos).toMatchObject({ CLIENTE_PADRAO: ctx.cliente, CONTA_CAIXA: ctx.conta, REC_PADRAO: ctx.tipoDinheiro, SETOR_PADRAO_SEPAR_PED: ctx.setor });
		expect(v.params).toEqual([1]);
	});

	test('NF-e e NFS-e nascem em homologação (ambiente 2)', async () => {
		const { linhas } = await rodar();
		expect(linhas('param_nfe')[0]).toMatchObject({ FILIAL: 1, AMBIENTE: 2 });
		expect(linhas('param_nfse')[0]).toMatchObject({ FILIAL: 1, AMBIENTE: 2 });
	});

	test('token da API do MaestriaTech: gerado por empresa, ativo e com todas as permissões', async () => {
		const { linhas, ctx } = await rodar();
		const [api] = linhas('parametro_api_sax');
		expect(api.TOKEN).toMatch(/^mt_[0-9a-f]{48}$/);
		expect(api.TOKEN.length).toBeLessThanOrEqual(51);
		expect(ctx.tokenApi).toBe(api.TOKEN);
		expect(api).toMatchObject({ ATIVO: 'S', PERMITIR_TODAS_EMPRESAS: 'S', CATEGORIA_GET: 'S', CATEGORIA_POST: 'S', PEDIDO_DELETE: 'S', DESCRICAO: 'API_SAXWEB' });
		expect((await rodar()).ctx.tokenApi).not.toBe(api.TOKEN);
	});

	test('os textos entram como o usuário digitaria, não em maiúsculas', async () => {
		const { linhas } = await rodar();
		expect(linhas('ct_mvto')[0].NOME).toBe('Caixa');
		expect(linhas('cad_categ')[0].DESCRICAO).toBe('Geral');
		expect(linhas('tab_precos')[0].DESCRICAO).toBe('Varejo');
		expect(linhas('cad_clie')[0].NOME).toBe('Consumidor final');
	});
});
