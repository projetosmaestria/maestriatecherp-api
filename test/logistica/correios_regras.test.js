/* Etiqueta dos Correios: regras puras (services/logistica/correios/regras.js). */
const r = require('../../services/logistica/correios/regras');

const pessoa = { nome: 'LOJA TESTE', documento: '11.222.333/0001-81', email: 'loja@exemplo.com.br', logradouro: 'RUA A', numero: '10', complemento: '', bairro: 'CENTRO', cidade: 'MARINGA', uf: 'PR', cep: '87013-000' };
const base = () => ({
	nota: {
		codigo: 1, numero: 55, chave: '4'.repeat(44), cancelada: false, entrada: false, peso: 1.25, total_produtos: 150.9, transportadora_nome: 'CORREIOS',
		destinatario: { ...pessoa, nome: 'MARIA APARECIDA DA SILVA', documento: '529.982.247-25', cep: '01310-100', uf: 'sp' },
		embalagem: { tipo: '002', altura: 10.2, largura: 20, comprimento: 30, diametro: 5 }, itens: [{ descricao: 'LIVRO', quantidade: 2, valor: 150.9 }],
	},
	config: { ativa: true, contrato: null, usuario: 'u', cartao: '99', tem_acesso: true, servico: '03298', servico_adicional: '000', declarar_valor: false, remetente: { ...pessoa }, logistica_reversa: false, informar_diametro: false },
});

test('nota completa não tem pendências; incompleta lista tudo de uma vez', () => {
	expect(r.pendencias(base())).toEqual([]);
	const d = base();
	d.nota.peso = 0; d.nota.itens = []; d.nota.embalagem = { tipo: '002', altura: 0, largura: 20, comprimento: 0 };
	d.nota.destinatario = { ...d.nota.destinatario, cep: '00000-000', numero: ' ', documento: '1' };
	d.config = { ...d.config, servico: '', tem_acesso: false, remetente: { ...pessoa, cep: '' } };
	const p = r.pendencias(d).join('\n');
	for (const t of ['não está ligada a um serviço', 'cartão de postagem', 'Remetente da empresa incompleto: CEP', 'número, CEP, CPF ou CNPJ', 'peso', 'altura, comprimento', 'declaração de conteúdo']) expect(p).toContain(t);
});

test('cancelada, entrada, integração desligada e contrato do cliente', () => {
	const d = base();
	Object.assign(d.nota, { cancelada: true, entrada: true }); d.config.ativa = false; d.config.contrato = { id: 1 }; d.config.tem_acesso = false;
	const p = r.pendencias(d).join('\n');
	for (const t of ['cancelado', 'nota de saída', 'desligada', 'do contrato do cliente']) expect(p).toContain(t);
});

test('corpo da pré-postagem: gramas, medidas para cima, chave e nomes completos', () => {
	const c = r.corpoPrePostagem({ ...base(), hoje: '2027-01-31' });
	expect(c).toMatchObject({ pesoInformado: '1250', alturaInformada: '11', codigoFormatoObjetoInformado: '2', dataPrevistaPostagem: '31/01/2027', dataValidadeLogReversa: '28/02/2027', logisticaReversa: 'N', chaveNFe: '4'.repeat(44) });
	expect(c.destinatario).toMatchObject({ nome: 'MARIA APARECIDA DA SILVA', cpfCnpj: '52998224725', endereco: { cep: '01310100', uf: 'SP' } });
	expect(c.diametroInformado).toBeUndefined();
	const rolo = base(); rolo.nota.embalagem = { tipo: '003', comprimento: 60, diametro: 12 };
	expect(r.corpoPrePostagem({ ...rolo, hoje: '2027-01-31' }).diametroInformado).toBe('12');
	const envelope = base(); envelope.nota.embalagem.tipo = '001'; envelope.nota.chave = '';
	const e = r.corpoPrePostagem({ ...envelope, hoje: '2027-01-31' });
	expect(e.alturaInformada).toBeUndefined(); expect(e.chaveNFe).toBeUndefined();
});

test('preço: parâmetros e leitura do valor', () => {
	const d = base(); d.config.servico_adicional = '019'; d.config.declarar_valor = true;
	expect(r.parametrosPreco(d)).toEqual({ cepOrigem: '87013000', cepDestino: '01310100', psObjeto: '1250', tpObjeto: '2', comprimento: '30', largura: '20', altura: '11', servicosAdicionais: '019', vlDeclarado: '150' });
	expect([r.preco('1.234,56'), r.preco('12.30'), r.preco(''), r.preco(null)]).toEqual([1234.56, 12.3, 0, 0]);
});

test('título com o acréscimo do contrato e embalagem digitada', () => {
	expect(r.tituloFrete({ frete: 22.8, contrato: { acrescimo: 10, dias_vencimento: 7 }, hoje: '2026-12-28' })).toEqual({ valor: 25.08, vencimento: '2027-01-04' });
	expect(r.lerEmbalagem({ tipo: '002', altura: '10,5', largura: 20, comprimento: 30 })).toEqual({ valores: { tipo: '002', altura: 10.5, largura: 20, comprimento: 30, diametro: 0 }, erros: [] });
	expect(r.lerEmbalagem({ tipo: '9', altura: 'x' }).erros).toHaveLength(2);
});
