import React, { useEffect, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { shopifyRequest } from '../../lib/api';
import toast from 'react-hot-toast';
import { Loader2, CheckCircle, PackageSearch, Tags, LayoutList } from 'lucide-react';

export const AnalyzeShopifyStep = () => {
  const { 
    shopifyDomain, 
    shopifyToken, 
    shopifyProducts, 
    setShopifyProducts, 
    shopifyCollections, 
    setShopifyCollections,
    setShopifyMetafieldDefinitions,
    nextStep 
  } = useAppStore();

  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({ tags: 0, productTypes: 0, vendors: 0 });
  const [scanStatus, setScanStatus] = useState('Starting Shopify scan...');

  useEffect(() => {
    const fetchShopifyData = async () => {
      try {
        setLoading(true);

        const products: any[] = [];
        let productCursor: string | null = null;
        let hasMoreProducts = true;

        const productsQuery = `
          query ProductsPage($cursor: String) {
            products(first: 250, after: $cursor) {
              edges {
                cursor
                node {
                  id
                  title
                  handle
                  descriptionHtml
                  tags
                  productType
                  vendor
                  category {
                    id
                    name
                    fullName
                  }
                  collections(first: 100) {
                    edges {
                      node {
                        id
                        title
                      }
                    }
                  }
                  media(first: 100) {
                    edges {
                      node {
                        id
                        ... on MediaImage {
                          image {
                            url
                          }
                        }
                      }
                    }
                  }
                  metafields(first: 100, namespace: "custom") {
                    edges {
                      node {
                        namespace
                        key
                        value
                        type
                      }
                    }
                  }
                  variants(first: 100) {
                    edges {
                      node {
                        id
                        sku
                        price
                      }
                    }
                  }
                }
              }
              pageInfo {
                hasNextPage
                endCursor
              }
            }
          }
        `;

        while (hasMoreProducts) {
          setScanStatus(`Scanning Shopify products... ${products.length} loaded`);
          const productsData = await shopifyRequest(shopifyDomain, shopifyToken, productsQuery, { cursor: productCursor });
          const edges = productsData.products.edges || [];
          products.push(...edges.map((edge: any) => edge.node));
          hasMoreProducts = productsData.products.pageInfo.hasNextPage;
          productCursor = productsData.products.pageInfo.endCursor;
        }
        
        const allTags = new Set<string>();
        const allTypes = new Set<string>();
        const allVendors = new Set<string>();
        
        products.forEach((p: any) => {
          p.tags.forEach((t: string) => allTags.add(t));
          if (p.productType) allTypes.add(p.productType);
          if (p.vendor) allVendors.add(p.vendor);
        });

        setStats({
          tags: allTags.size,
          productTypes: allTypes.size,
          vendors: allVendors.size,
        });

        setShopifyProducts(products);

        const collections: any[] = [];
        let collectionCursor: string | null = null;
        let hasMoreCollections = true;

        const collectionsQuery = `
          query CollectionsPage($cursor: String) {
            collections(first: 250, after: $cursor) {
              edges {
                cursor
                node {
                  id
                  title
                  ruleSet {
                    rules {
                      column
                    }
                  }
                }
              }
              pageInfo {
                hasNextPage
                endCursor
              }
            }
          }
        `;

        while (hasMoreCollections) {
          setScanStatus(`Scanning Shopify collections... ${collections.length} loaded`);
          const collectionsData = await shopifyRequest(shopifyDomain, shopifyToken, collectionsQuery, { cursor: collectionCursor });
          const edges = collectionsData.collections.edges || [];
          collections.push(...edges.map((edge: any) => edge.node));
          hasMoreCollections = collectionsData.collections.pageInfo.hasNextPage;
          collectionCursor = collectionsData.collections.pageInfo.endCursor;
        }
        setShopifyCollections(collections);

        setScanStatus('Scanning Shopify metafield definitions...');
        const metafieldDefinitionsQuery = `{
          metafieldDefinitions(first: 100, ownerType: PRODUCT, namespace: "custom") {
            edges {
              node {
                name
                namespace
                key
                type {
                  name
                }
                constraints {
                  key
                  values(first: 20) {
                    edges {
                      node {
                        value
                      }
                    }
                  }
                }
              }
            }
          }
        }`;
        const metafieldDefinitionsData = await shopifyRequest(shopifyDomain, shopifyToken, metafieldDefinitionsQuery);
        setShopifyMetafieldDefinitions(
          (metafieldDefinitionsData.metafieldDefinitions?.edges || []).map((edge: any) => ({
            name: edge.node.name,
            namespace: edge.node.namespace,
            key: edge.node.key,
            type: edge.node.type?.name || 'single_line_text_field',
            constraints: edge.node.constraints ? {
              key: edge.node.constraints.key,
              values: (edge.node.constraints.values?.edges || []).map((constraintEdge: any) => constraintEdge.node.value),
            } : null,
          }))
        );

      } catch (error: any) {
        toast.error('Failed to fetch Shopify structure: ' + error.message);
      } finally {
        setLoading(false);
      }
    };

    fetchShopifyData();
  }, []);

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Analyzing Shopify Store</h2>
          <p className="text-sm text-slate-500 mt-1">Loading all products and collections for accurate matching.</p>
        </div>
      </header>

      <div className="p-4 sm:p-8 max-w-4xl mx-auto w-full">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 bg-white rounded-xl border border-slate-200 shadow-sm">
            <Loader2 className="w-12 h-12 animate-spin text-blue-600 mb-6" />
            <p className="text-sm font-bold text-slate-500 uppercase tracking-widest animate-pulse">{scanStatus}</p>
          </div>
        ) : (
          <div className="space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="p-6 bg-white border border-slate-200 rounded-xl shadow-sm hover:border-slate-300 transition-colors">
                <div className="w-10 h-10 bg-blue-50 border border-blue-100 rounded-lg flex items-center justify-center mb-4">
                  <PackageSearch className="text-blue-600 w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Products Found</p>
                <p className="text-3xl font-bold text-slate-800">{shopifyProducts.length}</p>
              </div>
              
              <div className="p-6 bg-white border border-slate-200 rounded-xl shadow-sm hover:border-slate-300 transition-colors">
                <div className="w-10 h-10 bg-emerald-50 border border-emerald-100 rounded-lg flex items-center justify-center mb-4">
                  <LayoutList className="text-emerald-600 w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1">Collections</p>
                <div className="flex items-baseline gap-2">
                    <p className="text-3xl font-bold text-slate-800">{shopifyCollections.length}</p>
                    <p className="text-xs font-semibold text-emerald-600 uppercase">Smart & Manual</p>
                </div>
              </div>

              <div className="p-6 bg-white border border-slate-200 rounded-xl shadow-sm hover:border-slate-300 transition-colors">
                <div className="w-10 h-10 bg-indigo-50 border border-indigo-100 rounded-lg flex items-center justify-center mb-4">
                  <Tags className="text-indigo-600 w-5 h-5" />
                </div>
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Taxonomy Attributes</p>
                <div className="flex gap-4">
                    <div>
                        <p className="text-xl font-bold text-slate-800">{stats.tags}</p>
                        <p className="text-xs text-slate-500 uppercase font-semibold">Tags</p>
                    </div>
                    <div>
                        <p className="text-xl font-bold text-slate-800">{stats.productTypes}</p>
                        <p className="text-xs text-slate-500 uppercase font-semibold">Types</p>
                    </div>
                </div>
              </div>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-xl flex items-center space-x-4">
              <CheckCircle className="text-emerald-500 w-6 h-6 shrink-0" />
              <p className="text-sm font-medium text-emerald-800">Store structure analyzed successfully. Ready to analyze source data.</p>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-200 mt-6">
              <button 
                onClick={nextStep}
                className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-8 rounded-lg transition-colors shadow-sm"
              >
                Continue to Baserow Analysis
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
